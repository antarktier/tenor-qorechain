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
    /// @notice Owner-governed token allowlist; the owner authorizes with ML-DSA-87 as well.
    function setTokenApproval(Authorization calldata auth, bytes calldata signature) external nonReentrant {
        _consume(auth, signature, Op.ApproveToken);
        if (auth.account != owner) revert NotOwner();
        if (auth.asset == address(0)) revert ZeroAddress();
        bool approved = auth.quantity != 0;
        approvedToken[auth.asset] = approved;
        emit TokenApproval(auth.asset, approved);
    }

    /// @notice Hands token governance to a new owner. Bound to the current owner's ML-DSA-87 key.
    function transferOwnership(Authorization calldata auth, bytes calldata signature) external nonReentrant {
        _consume(auth, signature, Op.ApproveToken);
        if (auth.account != owner) revert NotOwner();
        if (auth.recipient == address(0) || auth.asset != address(0) || auth.quantity != 0) revert ZeroAddress();
        owner = auth.recipient;
    }

    /// @notice Pull `amount` of an approved token from the caller into `account`'s free balance.
    /// @dev Crediting value cannot harm the beneficiary, so deposits need no post-quantum authorization.
    function deposit(address token, uint256 amount, address account) external nonReentrant {
        if (!approvedToken[token]) revert TokenNotApproved(token);
        if (amount == 0) revert ZeroQuantity();
        if (account == address(0)) revert ZeroAddress();
        uint256 before = IERC20Minimal(token).balanceOf(address(this));
        _safeTransferFrom(token, msg.sender, address(this), amount);
        if (IERC20Minimal(token).balanceOf(address(this)) - before != amount) revert UnsupportedTokenBehaviour(token);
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
        (bool ok, bytes memory data) = token.call(abi.encodeCall(IERC20Minimal.transfer, (to, amount)));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool))) || (data.length == 0 && token.code.length == 0)) {
            revert TransferFailed(token);
        }
    }

    function _safeTransferFrom(address token, address from, address to, uint256 amount) internal {
        (bool ok, bytes memory data) = token.call(abi.encodeCall(IERC20Minimal.transferFrom, (from, to, amount)));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool))) || (data.length == 0 && token.code.length == 0)) {
            revert TransferFailed(token);
        }
    }
}
