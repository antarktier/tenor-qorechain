// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {SeriesFactory} from "./SeriesFactory.sol";
import {TenorMath} from "../lib/TenorMath.sol";
import {SeriesParams, SeriesState, Authorization, Op, OptionType} from "../lib/TenorTypes.sol";

/// @title PositionEngine
/// @notice Writing (issuance), tokenized long ownership, controlled transfers and cancellation.
abstract contract PositionEngine is SeriesFactory {
    event Written(
        bytes32 indexed seriesId, address indexed writer, address indexed holder, uint256 quantity, uint256 collateral
    );
    event Cancelled(
        bytes32 indexed seriesId, address indexed writer, uint256 quantity, uint256 underlyingOut, uint256 strikeOut
    );

    /// @notice Lock collateral from `account`'s free balance and mint `quantity` longs to `recipient`.
    function write(Authorization calldata auth, bytes calldata signature) external nonReentrant {
        _consume(auth, signature, Op.Write);
        _write(auth.seriesId, auth.account, auth.recipient, auth.quantity);
    }

    /// @notice Move long options to `recipient`. The only transfer path; there are no operator approvals.
    function transferPosition(Authorization calldata auth, bytes calldata signature) external nonReentrant {
        _consume(auth, signature, Op.Transfer);
        (SeriesParams storage p,) = _requireSeries(auth.seriesId);
        if (block.timestamp >= p.expiry) revert SeriesExpired(auth.seriesId);
        if (auth.quantity == 0) revert ZeroQuantity();
        if (auth.recipient == address(0)) revert ZeroAddress();
        _moveLong(auth.seriesId, auth.account, auth.recipient, auth.quantity);
    }

    /// @notice Close `quantity` matched long+short pairs before expiry and take a pro-rata pool share.
    /// @dev Cancellation is contractually permitted only before expiry and only for a writer holding
    ///      the offsetting longs, so no outstanding right loses its backing.
    function cancel(Authorization calldata auth, bytes calldata signature) external nonReentrant {
        _consume(auth, signature, Op.Cancel);
        bytes32 id = auth.seriesId;
        (SeriesParams storage p, SeriesState storage s) = _requireSeries(id);
        if (block.timestamp >= p.expiry) revert SeriesExpired(id);
        uint256 q = auth.quantity;
        if (q == 0) revert ZeroQuantity();
        if (auth.recipient == address(0)) revert ZeroAddress();
        _burnLong(id, auth.account, q);
        (uint256 uOut, uint256 kOut) = _releaseShort(id, p, s, auth.account, q, auth.recipient);
        s.longSupply -= q;
        s.totalCancelled += q;
        emit Cancelled(id, auth.account, q, uOut, kOut);
    }

    function _write(bytes32 id, address writer, address holder, uint256 q) internal {
        (SeriesParams storage p, SeriesState storage s) = _requireSeries(id);
        if (block.timestamp >= p.expiry) revert SeriesExpired(id);
        if (q == 0) revert ZeroQuantity();
        if (holder == address(0)) revert ZeroAddress();
        (address token, uint256 amount) = collateralFor(id, q);
        _debit(writer, token, amount);
        totalLocked[token] += amount;
        if (p.optionType == OptionType.Call) s.poolUnderlying += amount;
        else s.poolStrike += amount;
        s.longSupply += q;
        s.shortSupply += q;
        s.totalWritten += q;
        shortOf[id][writer] += q;
        longOf[id][holder] += q;
        emit TransferSingle(msg.sender, address(0), holder, uint256(id), q);
        emit Written(id, writer, holder, q, amount);
    }

    function _moveLong(bytes32 id, address from, address to, uint256 q) internal {
        uint256 bal = longOf[id][from];
        if (bal < q) revert InsufficientLong(from, q, bal);
        unchecked {
            longOf[id][from] = bal - q;
        }
        longOf[id][to] += q;
        emit TransferSingle(msg.sender, from, to, uint256(id), q);
    }

    function _burnLong(bytes32 id, address from, uint256 q) internal {
        uint256 bal = longOf[id][from];
        if (bal < q) revert InsufficientLong(from, q, bal);
        unchecked {
            longOf[id][from] = bal - q;
        }
        emit TransferSingle(msg.sender, from, address(0), uint256(id), q);
    }

    /// @dev Burns `q` writer claims and credits the pro-rata pool share (rounded down) to `to`.
    ///      Since shortSupply >= longSupply always holds, the remaining pool still covers every
    ///      outstanding long (see docs/formal-spec.md, property C1).
    function _releaseShort(
        bytes32 id,
        SeriesParams storage p,
        SeriesState storage s,
        address writer,
        uint256 q,
        address to
    ) internal returns (uint256 uOut, uint256 kOut) {
        uint256 bal = shortOf[id][writer];
        if (bal < q) revert InsufficientShort(writer, q, bal);
        uint256 supply = s.shortSupply;
        uOut = TenorMath.mulDiv(s.poolUnderlying, q, supply);
        kOut = TenorMath.mulDiv(s.poolStrike, q, supply);
        unchecked {
            shortOf[id][writer] = bal - q;
        }
        s.shortSupply = supply - q;
        if (uOut != 0) {
            s.poolUnderlying -= uOut;
            totalLocked[p.underlying] -= uOut;
            _credit(to, p.underlying, uOut);
        }
        if (kOut != 0) {
            s.poolStrike -= kOut;
            totalLocked[p.strikeAsset] -= kOut;
            _credit(to, p.strikeAsset, kOut);
        }
    }
}
