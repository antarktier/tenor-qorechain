// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

/// @title TenorMath
/// @notice Deterministic fixed-point arithmetic for option notional, collateral and settlement amounts.
/// @dev Prices are WAD (1e18) scaled: strike asset base units per 1e18 underlying base units.
///      Rounding always favours the collateral pool: amounts paid into the pool round up,
///      amounts paid out of the pool round down.
library TenorMath {
    uint256 internal constant WAD = 1e18;

    error MathOverflow();
    error DivisionByZero();

    /// @notice floor(a * b / d) with a 512-bit intermediate product.
    function mulDiv(uint256 a, uint256 b, uint256 d) internal pure returns (uint256 result) {
        if (d == 0) revert DivisionByZero();
        uint256 prod0;
        uint256 prod1;
        assembly {
            let mm := mulmod(a, b, not(0))
            prod0 := mul(a, b)
            prod1 := sub(sub(mm, prod0), lt(mm, prod0))
        }
        if (prod1 == 0) {
            return prod0 / d;
        }
        if (d <= prod1) revert MathOverflow();
        uint256 remainder;
        assembly {
            remainder := mulmod(a, b, d)
            prod1 := sub(prod1, gt(remainder, prod0))
            prod0 := sub(prod0, remainder)
        }
        unchecked {
            uint256 twos = d & (~d + 1);
            assembly {
                d := div(d, twos)
                prod0 := div(prod0, twos)
                twos := add(div(sub(0, twos), twos), 1)
            }
            prod0 |= prod1 * twos;
            uint256 inverse = (3 * d) ^ 2;
            inverse *= 2 - d * inverse;
            inverse *= 2 - d * inverse;
            inverse *= 2 - d * inverse;
            inverse *= 2 - d * inverse;
            inverse *= 2 - d * inverse;
            inverse *= 2 - d * inverse;
            result = prod0 * inverse;
        }
    }

    /// @notice ceil(a * b / d).
    function mulDivUp(uint256 a, uint256 b, uint256 d) internal pure returns (uint256 result) {
        result = mulDiv(a, b, d);
        if (mulmod(a, b, d) != 0) {
            if (result == type(uint256).max) revert MathOverflow();
            unchecked {
                result += 1;
            }
        }
    }

    /// @notice Underlying base units represented by `quantity` options of `contractSize`.
    function underlyingNotional(uint256 quantity, uint256 contractSize) internal pure returns (uint256) {
        return quantity * contractSize;
    }

    /// @notice Strike asset owed for `underlyingAmount` at `strikePrice`, rounded down (pool pays out).
    function strikeDown(uint256 underlyingAmount, uint256 strikePrice) internal pure returns (uint256) {
        return mulDiv(underlyingAmount, strikePrice, WAD);
    }

    /// @notice Strike asset owed for `underlyingAmount` at `strikePrice`, rounded up (pool receives).
    function strikeUp(uint256 underlyingAmount, uint256 strikePrice) internal pure returns (uint256) {
        return mulDivUp(underlyingAmount, strikePrice, WAD);
    }
}
