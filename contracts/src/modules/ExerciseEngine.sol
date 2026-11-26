// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {PositionEngine} from "./PositionEngine.sol";
import {TenorMath} from "../lib/TenorMath.sol";
import {SeriesParams, SeriesState, Authorization, Op, OptionType, ExerciseStyle} from "../lib/TenorTypes.sol";

/// @title ExerciseEngine
/// @notice Physical settlement of exercised rights and expiration/reclamation of collateral.
abstract contract ExerciseEngine is PositionEngine {
    event Exercised(
        bytes32 indexed seriesId,
        address indexed holder,
        address indexed recipient,
        uint256 quantity,
        uint256 paid,
        uint256 received
    );
    event SeriesFinalized(bytes32 indexed seriesId, uint256 expiredLongs);
    event Reclaimed(
        bytes32 indexed seriesId, address indexed writer, uint256 quantity, uint256 underlyingOut, uint256 strikeOut
    );

    /// @notice European series may only be exercised within this window before expiry.
    uint256 public constant EUROPEAN_WINDOW = 1 hours;

    /// @notice Exercise `quantity` longs. Call: pay strike, receive underlying. Put: deliver underlying, receive strike.
    /// @dev `auth.limit` caps the amount the holder pays (slippage-free bound bound into the signature).
    function exercise(Authorization calldata auth, bytes calldata signature) external nonReentrant {
        _consume(auth, signature, Op.Exercise);
        bytes32 id = auth.seriesId;
        (SeriesParams storage p, SeriesState storage s) = _requireSeries(id);
        if (block.timestamp >= p.expiry) revert SeriesExpired(id);
        if (p.exerciseStyle == ExerciseStyle.European && block.timestamp + EUROPEAN_WINDOW < p.expiry) {
            revert ExerciseWindowClosed(id);
        }
        uint256 q = auth.quantity;
        if (q == 0) revert ZeroQuantity();
        if (auth.recipient == address(0)) revert ZeroAddress();

        _burnLong(id, auth.account, q);
        s.longSupply -= q;
        s.totalExercised += q;

        uint256 notional = TenorMath.underlyingNotional(q, p.contractSize);
        uint256 paid;
        uint256 received;
        if (p.optionType == OptionType.Call) {
            paid = TenorMath.strikeUp(notional, p.strikePrice);
            received = notional;
            if (paid > auth.limit) revert SlippageExceeded(paid, auth.limit);
            _debit(auth.account, p.strikeAsset, paid);
            s.poolStrike += paid;
            totalLocked[p.strikeAsset] += paid;
            s.poolUnderlying -= received;
            totalLocked[p.underlying] -= received;
            _credit(auth.recipient, p.underlying, received);
        } else {
            paid = notional;
            received = TenorMath.strikeDown(notional, p.strikePrice);
            if (paid > auth.limit) revert SlippageExceeded(paid, auth.limit);
            _debit(auth.account, p.underlying, paid);
            s.poolUnderlying += paid;
            totalLocked[p.underlying] += paid;
            s.poolStrike -= received;
            totalLocked[p.strikeAsset] -= received;
            _credit(auth.recipient, p.strikeAsset, received);
        }
        emit Exercised(id, auth.account, auth.recipient, q, paid, received);
    }

    /// @notice Permissionless finalization of a matured series: unexercised longs expire worthless.
    function finalize(bytes32 seriesId) public {
        (SeriesParams storage p, SeriesState storage s) = _requireSeries(seriesId);
        if (block.timestamp < p.expiry) revert SeriesNotExpired(seriesId);
        if (s.finalized) return;
        s.finalized = true;
        uint256 expired = s.longSupply;
        s.longSupply = 0;
        emit SeriesFinalized(seriesId, expired);
    }

    /// @notice After expiry, burn writer claims and release the pro-rata pool (collateral + exercise proceeds).
    function reclaim(Authorization calldata auth, bytes calldata signature) external nonReentrant {
        _consume(auth, signature, Op.Reclaim);
        bytes32 id = auth.seriesId;
        finalize(id);
        (SeriesParams storage p, SeriesState storage s) = _requireSeries(id);
        if (auth.quantity == 0) revert ZeroQuantity();
        if (auth.recipient == address(0)) revert ZeroAddress();
        (uint256 uOut, uint256 kOut) = _releaseShort(id, p, s, auth.account, auth.quantity, auth.recipient);
        emit Reclaimed(id, auth.account, auth.quantity, uOut, kOut);
    }
}
