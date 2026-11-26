// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {ExerciseEngine} from "./ExerciseEngine.sol";
import {PqcAuth} from "../lib/PqcAuth.sol";
import {SeriesParams, Authorization, Order, Op} from "../lib/TenorTypes.sol";

/// @title TradingEngine
/// @notice Premium settlement for ML-DSA-87 signed orders: primary issuance and secondary trading,
///         partial fills, cancellation and expiration, with atomic position exchange.
abstract contract TradingEngine is ExerciseEngine {
    error OrderExpired(bytes32 orderHash);
    error OrderCancelled(bytes32 orderHash);
    error OrderOverfilled(bytes32 orderHash, uint256 remaining);
    error OrderMismatch();
    error SelfTrade();
    error WrongTakerSender();

    event OrderFilled(
        bytes32 indexed orderHash,
        bytes32 indexed seriesId,
        address indexed maker,
        address taker,
        bool makerIsBuyer,
        bool primary,
        uint256 quantity,
        uint256 premium
    );
    event OrderCancelledEvent(bytes32 indexed orderHash, address indexed maker);

    uint256 internal constant FLAG_TAKER_WRITES = 1;

    mapping(bytes32 orderHash => uint256) public filled;
    mapping(bytes32 orderHash => bool) public cancelledOrder;

    event OrderPosted(bytes32 indexed orderHash, bytes32 indexed seriesId, Order order, bytes signature);
    mapping(bytes32 orderHash => bool) public posted;

    /// @notice Publish a verified order for discovery through Tenor's event log.
    function postOrder(Order calldata order, bytes calldata signature) external nonReentrant {
        bytes32 h = PqcAuth.orderHash(order);
        _checkMaker(order, h);
        if (msg.sender != order.maker || posted[h] || order.quantity == 0) revert OrderMismatch();
        PqcAuth.requireValid(order.maker, signature, PqcAuth.orderMessage(order));
        posted[h] = true;
        emit OrderPosted(h, order.seriesId, order, signature);
    }

    function hashOrder(Order calldata order) external pure returns (bytes32) {
        return PqcAuth.orderHash(order);
    }

    /// @notice Cancel an order; `auth.limit` carries the order hash.
    function cancelOrder(Order calldata order, Authorization calldata auth, bytes calldata signature)
        external
        nonReentrant
    {
        _consume(auth, signature, Op.CancelOrder);
        bytes32 h = PqcAuth.orderHash(order);
        if (auth.account != order.maker || bytes32(auth.limit) != h) revert OrderMismatch();
        cancelledOrder[h] = true;
        emit OrderCancelledEvent(h, order.maker);
    }

    /// @notice Atomically fill `auth.quantity` of a maker order. Both maker and taker authorize with ML-DSA-87.
    /// @dev Taker auth binds the order hash (`limit`), premium token (`asset`), fill size (`quantity`),
    ///      recipient of longs or premium (`recipient`) and whether the taker writes the options it sells (`flags`).
    function fillOrder(
        Order calldata order,
        bytes calldata makerSignature,
        Authorization calldata auth,
        bytes calldata takerSignature
    ) external nonReentrant {
        if (msg.sender != auth.account) revert WrongTakerSender();
        bytes32 h = PqcAuth.orderHash(order);
        _checkOrder(order, h, auth);
        PqcAuth.requireValid(order.maker, makerSignature, PqcAuth.orderMessage(order));
        _consume(auth, takerSignature, Op.Fill);

        uint256 q = auth.quantity;
        uint256 remaining = order.quantity - filled[h];
        if (q == 0) revert ZeroQuantity();
        if (q > remaining) revert OrderOverfilled(h, remaining);
        filled[h] += q;

        uint256 premium = q * order.premiumPerOption;
        address taker = auth.account;
        bool primary;
        if (order.isBuy) {
            // Maker buys longs and pays premium; taker sells existing longs or writes new ones.
            primary = auth.flags & FLAG_TAKER_WRITES != 0;
            _debit(order.maker, order.premiumToken, premium);
            _credit(auth.recipient, order.premiumToken, premium);
            if (primary) _write(order.seriesId, taker, order.maker, q);
            else _moveLong(order.seriesId, taker, order.maker, q);
        } else {
            // Maker sells; taker pays premium and receives longs at `recipient`.
            primary = order.writeOnFill;
            _debit(taker, order.premiumToken, premium);
            _credit(order.maker, order.premiumToken, premium);
            if (primary) _write(order.seriesId, order.maker, auth.recipient, q);
            else _moveLong(order.seriesId, order.maker, auth.recipient, q);
        }
        emit OrderFilled(h, order.seriesId, order.maker, taker, order.isBuy, primary, q, premium);
    }

    function _checkMaker(Order calldata order, bytes32 h) private view {
        if (order.verifyingContract != address(this) || order.chainId != block.chainid) revert OrderMismatch();
        if (order.deadline < block.timestamp) revert OrderExpired(h);
        if (cancelledOrder[h]) revert OrderCancelled(h);
        if (order.nonce < minNonce[order.maker]) revert NonceTooLow(order.maker, order.nonce);
        if (order.isBuy && order.writeOnFill) revert OrderMismatch();
        if (!approvedToken[order.premiumToken]) revert TokenNotApproved(order.premiumToken);
        (SeriesParams storage p,) = _requireSeries(order.seriesId);
        if (block.timestamp >= p.expiry) revert SeriesExpired(order.seriesId);
    }

    function _checkOrder(Order calldata order, bytes32 h, Authorization calldata auth) internal view {
        _checkMaker(order, h);
        if (bytes32(auth.limit) != h || auth.asset != order.premiumToken || auth.seriesId != order.seriesId) {
            revert OrderMismatch();
        }
        if (auth.recipient == address(0)) revert ZeroAddress();
        if (auth.account == order.maker) revert SelfTrade();
    }
}
