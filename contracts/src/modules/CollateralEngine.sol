// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {TenorBase} from "./TenorBase.sol";
import {Authorization, Op} from "../lib/TenorTypes.sol";

interface IERC20Minimal {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title CollateralEngine
/// @notice Deposits, free/locked balances and redemption of collateral in approved tokens.
abstract contract CollateralEngine is TenorBase {
    address public pendingOwner;

    event OwnershipProposed(address indexed owner, address indexed candidate);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    modifier onlyOwnerAuthorization(Authorization calldata auth) {
        if (auth.account != owner) revert NotOwner();
        _;
    }

    function setTokenApproval(Authorization calldata auth, bytes calldata signature)
        external
        nonReentrant
        onlyOwnerAuthorization(auth)
    {
        _consume(auth, signature, Op.ApproveToken);
        if (auth.asset == address(0)) revert ZeroAddress();
        bool approved = auth.quantity != 0;
        if (approved && auth.asset.code.length == 0) revert TransferFailed(auth.asset);
        approvedToken[auth.asset] = approved;
        emit TokenApproval(auth.asset, approved);
    }

    /// @notice Propose a successor. A zero recipient revokes the pending proposal.
    function transferOwnership(Authorization calldata auth, bytes calldata signature)
        external
        nonReentrant
        onlyOwnerAuthorization(auth)
    {
        _consume(auth, signature, Op.ProposeOwner);
        pendingOwner = auth.recipient;
        emit OwnershipProposed(owner, pendingOwner);
    }

    /// @notice The pending owner must authorize acceptance of a particular owner's proposal.
    function acceptOwnership(Authorization calldata auth, bytes calldata signature) external nonReentrant {
        if (auth.account != pendingOwner || auth.recipient != owner) revert NotOwner();
        _consume(auth, signature, Op.AcceptOwner);
        emit OwnershipTransferred(owner, auth.account);
        owner = auth.account;
        delete pendingOwner;
    }

    /// @notice Pull `amount` of an approved token from the caller into `account`'s free balance.
    /// @dev Crediting value cannot harm the beneficiary, so deposits need no post-quantum authorization.
    function deposit(address token, uint256 amount, address account) external nonReentrant {
        if (!approvedToken[token]) revert TokenNotApproved(token);
        if (amount == 0) revert ZeroQuantity();
        if (account == address(0)) revert ZeroAddress();
        uint256 before = IERC20Minimal(token).balanceOf(address(this));
        _safeTransferFrom(token, msg.sender, address(this), amount);
        uint256 afterBalance = IERC20Minimal(token).balanceOf(address(this));
        if (afterBalance < before || afterBalance - before != amount) revert UnsupportedTokenBehaviour(token);
        _credit(account, token, amount);
        emit Deposited(account, token, amount);
    }

    /// @notice Redeem free collateral to an external recipient.
    function withdraw(Authorization calldata auth, bytes calldata signature) external nonReentrant {
        _consume(auth, signature, Op.Withdraw);
        if (auth.quantity == 0) revert ZeroQuantity();
        if (auth.recipient == address(0)) revert ZeroAddress();
        _debit(auth.account, auth.asset, auth.quantity);
        _safeTransfer(auth.asset, auth.recipient, auth.quantity);
        emit Withdrawn(auth.account, auth.asset, auth.quantity, auth.recipient);
    }

    /// @notice Invalidate every unused authorization and open order below `auth.quantity`.
    function raiseMinNonce(Authorization calldata auth, bytes calldata signature) external nonReentrant {
        _consume(auth, signature, Op.BumpNonce);
        if (auth.quantity <= minNonce[auth.account]) revert NonceTooLow(auth.account, auth.quantity);
        minNonce[auth.account] = auth.quantity;
        emit MinNonceRaised(auth.account, auth.quantity);
    }

    function _safeTransfer(address token, address to, uint256 amount) internal {
        _callToken(token, abi.encodeCall(IERC20Minimal.transfer, (to, amount)));
    }

    function _safeTransferFrom(address token, address from, address to, uint256 amount) internal {
        _callToken(token, abi.encodeCall(IERC20Minimal.transferFrom, (from, to, amount)));
    }

    function _callToken(address token, bytes memory input) private {
        if (token.code.length == 0) revert TransferFailed(token);
        (bool ok, bytes memory data) = token.call(input);
        if (!ok) revert TransferFailed(token);
        if (data.length != 0 && (data.length != 32 || abi.decode(data, (uint256)) != 1)) {
            revert TransferFailed(token);
        }
    }
}
