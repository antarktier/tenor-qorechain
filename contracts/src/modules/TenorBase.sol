// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {SeriesParams, SeriesState, Authorization, Op} from "../lib/TenorTypes.sol";
import {PqcAuth} from "../lib/PqcAuth.sol";

/// @title TenorBase
/// @notice Shared storage, errors, events, reentrancy guard and post-quantum authorization consumption.
abstract contract TenorBase {
    // ----- errors -----
    error Reentrancy();
    error WrongOperation(Op expected, Op actual);
    error WrongContract();
    error WrongChain();
    error AuthorizationExpired();
    error NonceUsed(address account, uint256 nonce);
    error NonceTooLow(address account, uint256 nonce);
    error TokenNotApproved(address token);
    error UnsupportedTokenBehaviour(address token);
    error TransferFailed(address token);
    error InvalidSeries();
    error UnknownSeries(bytes32 seriesId);
    error SeriesExpired(bytes32 seriesId);
    error SeriesNotExpired(bytes32 seriesId);
    error ExerciseWindowClosed(bytes32 seriesId);
    error ZeroQuantity();
    error ZeroAddress();
    error InsufficientBalance(address account, address token, uint256 needed, uint256 available);
    error InsufficientLong(address account, uint256 needed, uint256 available);
    error InsufficientShort(address account, uint256 needed, uint256 available);
    error SlippageExceeded(uint256 required, uint256 limit);
    error NotOwner();

    // ----- events -----
    event TokenApproval(address indexed token, bool approved);
    event Deposited(address indexed account, address indexed token, uint256 amount);
    event Withdrawn(address indexed account, address indexed token, uint256 amount, address recipient);
    event AuthorizationConsumed(address indexed account, Op indexed op, uint256 nonce, bytes32 authHash);
    event MinNonceRaised(address indexed account, uint256 minNonce);
    /// @dev ERC-1155 compatible event so indexers can follow long option tokens (id = seriesId).
    event TransferSingle(
        address indexed operator, address indexed from, address indexed to, uint256 id, uint256 value
    );

    uint256 private _lock = 1;

    address public owner;
    mapping(address token => bool) public approvedToken;
    /// @notice Free (unlocked) collateral ledger.
    mapping(address account => mapping(address token => uint256)) public balanceOfToken;
    /// @notice Total free balance per token across accounts (accounting invariant support).
    mapping(address token => uint256) public totalFree;
    /// @notice Total tokens locked in series pools per token.
    mapping(address token => uint256) public totalLocked;

    mapping(bytes32 seriesId => SeriesParams) internal _params;
    mapping(bytes32 seriesId => SeriesState) internal _state;
    bytes32[] internal _seriesIds;

    /// @notice Long option balances (tokenized rights), id = seriesId.
    mapping(bytes32 seriesId => mapping(address account => uint256)) public longOf;
    /// @notice Writer claims on a series collateral pool.
    mapping(bytes32 seriesId => mapping(address account => uint256)) public shortOf;

    mapping(address account => mapping(uint256 nonce => bool)) public nonceUsed;
    mapping(address account => uint256) public minNonce;

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    /// @dev Validates every bound field and verifies the ML-DSA-87 signature, then burns the nonce.
    function _consume(Authorization calldata auth, bytes calldata signature, Op expected) internal {
        if (auth.op != expected) revert WrongOperation(expected, auth.op);
        if (auth.verifyingContract != address(this)) revert WrongContract();
        if (auth.chainId != block.chainid) revert WrongChain();
        if (auth.deadline < block.timestamp) revert AuthorizationExpired();
        if (auth.account == address(0)) revert ZeroAddress();
        if (auth.nonce < minNonce[auth.account]) revert NonceTooLow(auth.account, auth.nonce);
        if (nonceUsed[auth.account][auth.nonce]) revert NonceUsed(auth.account, auth.nonce);
        bytes memory message = PqcAuth.authMessage(auth);
        PqcAuth.requireValid(auth.account, signature, message);
        nonceUsed[auth.account][auth.nonce] = true;
        emit AuthorizationConsumed(auth.account, auth.op, auth.nonce, keccak256(message));
    }

    function _debit(address account, address token, uint256 amount) internal {
        uint256 available = balanceOfToken[account][token];
        if (available < amount) revert InsufficientBalance(account, token, amount, available);
        unchecked {
            balanceOfToken[account][token] = available - amount;
        }
        totalFree[token] -= amount;
    }

    function _credit(address account, address token, uint256 amount) internal {
        balanceOfToken[account][token] += amount;
        totalFree[token] += amount;
    }

    function _requireSeries(bytes32 seriesId) internal view returns (SeriesParams storage p, SeriesState storage s) {
        s = _state[seriesId];
        if (!s.exists) revert UnknownSeries(seriesId);
        p = _params[seriesId];
    }
}
