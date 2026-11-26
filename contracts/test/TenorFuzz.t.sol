// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {TenorTestBase} from "./TenorTestBase.sol";
import {TenorMath} from "../src/lib/TenorMath.sol";
import {SeriesParams, SeriesState, OptionType, ExerciseStyle, Authorization, Op} from "../src/lib/TenorTypes.sol";

/// @notice Financial arithmetic verification and property fuzzing.
contract TenorFuzzTest is TenorTestBase {
    function testFuzz_reclaimUsesWideProduct(uint128 extra) public {
        SeriesParams memory p = callParams();
        p.contractSize = 1;
        p.strikePrice = WAD;
        bytes32 id = tenor.createSeries(p);
        uint256 quantity = (1 << 200) + uint256(extra);
        fund(alice, weth, quantity);
        write(id, alice, alice, quantity);
        vm.warp(T0 + 31 days);
        Authorization memory a = auth(Op.Reclaim, alice, id, address(0), quantity - 1, 0, alice);
        tenor.reclaim(a, signAuth(a));
        assertEq(tenor.balanceOfToken(alice, address(weth)), quantity - 1, "released");
        assertEq(tenor.seriesState(id).poolUnderlying, 1, "remaining");
    }

    function testFuzz_mulDivMatchesNaive(uint128 a, uint128 b, uint128 d) public {
        vm.assume(d != 0);
        uint256 expected = uint256(a) * uint256(b) / uint256(d);
        assertEq(TenorMath.mulDiv(a, b, d), expected, "floor");
        uint256 up = TenorMath.mulDivUp(a, b, d);
        assertTrue(up == expected || up == expected + 1, "ceil");
        assertTrue((up == expected) == (uint256(a) * uint256(b) % uint256(d) == 0), "ceil exact");
    }

    function testFuzz_mulDivFullPrecision(uint256 a, uint256 b) public {
        vm.assume(b != 0);
        // (a * b) / b == a even when a * b overflows 256 bits.
        assertEq(TenorMath.mulDiv(a, b, b), a, "512-bit");
    }

    function testFuzz_roundingNeverCreatesUnbackedPutObligations(
        uint256 strike,
        uint256 size,
        uint8 w1,
        uint8 w2,
        uint8 e1
    ) public {
        strike = bound(strike, 1, 1e30);
        size = bound(size, 1, 1e24);
        vm.assume(TenorMath.strikeDown(size, strike) != 0);
        uint256 q1 = bound(w1, 1, 50);
        uint256 q2 = bound(w2, 1, 50);
        uint256 qe = bound(e1, 1, q1 + q2);
        // pool receives ceil per write, pays floor per exercise
        uint256 pool = TenorMath.strikeUp(q1 * size, strike) + TenorMath.strikeUp(q2 * size, strike);
        pool -= TenorMath.strikeDown(qe * size, strike);
        uint256 outstanding = q1 + q2 - qe;
        assertTrue(pool >= TenorMath.strikeUp(outstanding * size, strike), "backed");
    }

    function testFuzz_callLifecycleConservesAssets(uint8 written, uint8 exercised, uint8 cancelled) public {
        bytes32 id = tenor.createSeries(callParams());
        uint256 w = bound(written, 1, 40);
        uint256 x = bound(exercised, 0, w);
        uint256 c = bound(cancelled, 0, w - x);
        fund(alice, weth, w * 1e18);
        write(id, alice, alice, w);
        if (x > 0) {
            Authorization memory t = auth(Op.Transfer, alice, id, address(0), x, 0, bob);
            tenor.transferPosition(t, signAuth(t));
            fund(bob, usdc, x * 2000e6);
            exercise(id, bob, x, x * 2000e6);
        }
        if (c > 0) {
            Authorization memory a = auth(Op.Cancel, alice, id, address(0), c, 0, alice);
            tenor.cancel(a, signAuth(a));
        }
        SeriesState memory s = tenor.seriesState(id);
        assertTrue(s.poolUnderlying >= s.longSupply * 1e18, "collateralized");
        assertEq(
            weth.balanceOf(address(tenor)),
            tenor.totalFree(address(weth)) + tenor.totalLocked(address(weth)),
            "weth conservation"
        );
        assertEq(
            usdc.balanceOf(address(tenor)),
            tenor.totalFree(address(usdc)) + tenor.totalLocked(address(usdc)),
            "usdc conservation"
        );
        vm.warp(T0 + 31 days);
        uint256 rest = tenor.shortOf(id, alice);
        if (rest > 0) {
            Authorization memory r = auth(Op.Reclaim, alice, id, address(0), rest, 0, alice);
            tenor.reclaim(r, signAuth(r));
        }
        assertEq(tenor.totalLocked(address(weth)), 0, "weth released");
        assertEq(tenor.totalLocked(address(usdc)), 0, "usdc released");
    }
}
