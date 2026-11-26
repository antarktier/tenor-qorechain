// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {CollateralEngine} from "./CollateralEngine.sol";
import {TenorMath} from "../lib/TenorMath.sol";
import {SeriesParams, SeriesState, OptionType} from "../lib/TenorTypes.sol";

/// @title SeriesFactory
/// @notice Validates and registers option series under a deterministic identifier.
abstract contract SeriesFactory is CollateralEngine {
    event SeriesCreated(
        bytes32 indexed seriesId,
        address indexed underlying,
        address indexed strikeAsset,
        uint256 strikePrice,
        uint256 contractSize,
        uint64 expiry,
        OptionType optionType,
        uint8 exerciseStyle
    );

    uint256 public constant MAX_TENOR = 730 days;

    /// @notice Equivalent parameters always map to the same series id.
    function seriesIdOf(SeriesParams memory p) public pure returns (bytes32) {
        return keccak256(abi.encode("TENOR_SERIES_V1", p));
    }

    /// @notice Register a series. Permissionless; parameters are validated, duplicates return the existing id.
    function createSeries(SeriesParams calldata p) external returns (bytes32 seriesId) {
        if (!approvedToken[p.underlying] || !approvedToken[p.strikeAsset]) revert InvalidSeries();
        if (p.underlying == p.strikeAsset) revert InvalidSeries();
        if (p.strikePrice == 0 || p.contractSize == 0) revert InvalidSeries();
        if (p.expiry <= block.timestamp || p.expiry > block.timestamp + MAX_TENOR) revert InvalidSeries();
        // Every single contract must carry a non-zero strike notional so rounding cannot zero a payout.
        if (TenorMath.strikeDown(p.contractSize, p.strikePrice) == 0) revert InvalidSeries();
        seriesId = seriesIdOf(p);
        SeriesState storage s = _state[seriesId];
        if (s.exists) return seriesId;
        s.exists = true;
        _params[seriesId] = p;
        _seriesIds.push(seriesId);
        emit SeriesCreated(
            seriesId,
            p.underlying,
            p.strikeAsset,
            p.strikePrice,
            p.contractSize,
            p.expiry,
            p.optionType,
            uint8(p.exerciseStyle)
        );
    }

    function seriesCount() external view returns (uint256) {
        return _seriesIds.length;
    }

    function seriesAt(uint256 index) external view returns (bytes32) {
        return _seriesIds[index];
    }

    uint256 public constant MAX_SERIES_PAGE = 100;
    error SeriesPageTooLarge();

    function seriesPage(uint256 offset, uint256 limit) external view returns (bytes32[] memory ids) {
        if (limit > MAX_SERIES_PAGE) revert SeriesPageTooLarge();
        uint256 count = _seriesIds.length;
        if (offset >= count) return new bytes32[](0);
        uint256 remaining = count - offset;
        uint256 length = limit < remaining ? limit : remaining;
        ids = new bytes32[](length);
        for (uint256 i; i < length; ++i) ids[i] = _seriesIds[offset + i];
    }

    function seriesParams(bytes32 seriesId) external view returns (SeriesParams memory) {
        return _params[seriesId];
    }

    function seriesState(bytes32 seriesId) external view returns (SeriesState memory) {
        return _state[seriesId];
    }

    /// @notice Collateral locked per `quantity` options when written (rounded up for puts).
    function collateralFor(bytes32 seriesId, uint256 quantity) public view returns (address token, uint256 amount) {
        (SeriesParams storage p,) = _requireSeries(seriesId);
        uint256 notional = TenorMath.underlyingNotional(quantity, p.contractSize);
        if (p.optionType == OptionType.Call) return (p.underlying, notional);
        return (p.strikeAsset, TenorMath.strikeUp(notional, p.strikePrice));
    }
}
