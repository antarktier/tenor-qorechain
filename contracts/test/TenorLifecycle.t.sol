// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {TenorTestBase} from "./TenorTestBase.sol";
import {TenorBase} from "../src/modules/TenorBase.sol";
import {SeriesParams, SeriesState, Authorization, Op, OptionType, ExerciseStyle} from "../src/lib/TenorTypes.sol";

contract TenorLifecycleTest is TenorTestBase {
    bytes32 callId;
    bytes32 putId;

    function setUp() public override {
        super.setUp();
        callId = tenor.createSeries(callParams());
        putId = tenor.createSeries(putParams());
    }

    function test_seriesIdIsDeterministicAndDeduplicated() public {
        assertTrue(tenor.seriesIdOf(callParams()) == callId, "id");
        assertTrue(tenor.createSeries(callParams()) == callId, "dup");
        assertEq(tenor.seriesCount(), 2, "count");
    }

    function test_factoryRejectsInvalidParameters() public {
        SeriesParams memory p = callParams();
        p.strikePrice = 0;
        vm.expectRevert(TenorBase.InvalidSeries.selector);
        tenor.createSeries(p);
        p = callParams();
        p.expiry = T0;
        vm.expectRevert(TenorBase.InvalidSeries.selector);
        tenor.createSeries(p);
        p = callParams();
        p.strikeAsset = p.underlying;
        vm.expectRevert(TenorBase.InvalidSeries.selector);
        tenor.createSeries(p);
        p = callParams();
        p.underlying = address(0xdead);
        vm.expectRevert(TenorBase.InvalidSeries.selector);
        tenor.createSeries(p);
        p = callParams();
        p.contractSize = 1; // 1 wei * 2000e6 / 1e18 rounds to zero strike notional
        vm.expectRevert(TenorBase.InvalidSeries.selector);
        tenor.createSeries(p);
    }

    function test_callWriteLocksUnderlying() public {
        fund(alice, weth, 5e18);
        write(callId, alice, alice, 3);
        assertEq(tenor.balanceOfToken(alice, address(weth)), 2e18, "free");
        assertEq(tenor.totalLocked(address(weth)), 3e18, "locked");
        assertEq(tenor.longOf(callId, alice), 3, "long");
        assertEq(tenor.shortOf(callId, alice), 3, "short");
    }

    function test_putWriteLocksStrike() public {
        fund(alice, usdc, 10_000e6);
        write(putId, alice, bob, 2);
        assertEq(tenor.balanceOfToken(alice, address(usdc)), 10_000e6 - 3600e6, "free");
        assertEq(tenor.longOf(putId, bob), 2, "bob long");
    }

    function test_writeRequiresFreeCollateral() public {
        fund(alice, weth, 1e18);
        Authorization memory a = auth(Op.Write, alice, callId, address(0), 2, 0, alice);
        bytes memory sig = signAuth(a);
        vm.expectRevert(
            abi.encodeWithSelector(TenorBase.InsufficientBalance.selector, alice, address(weth), 2e18, 1e18)
        );
        tenor.write(a, sig);
    }

    function test_partialCallExercisePhysicallySettles() public {
        fund(alice, weth, 3e18);
        write(callId, alice, bob, 3);
        fund(bob, usdc, 4000e6);
        exercise(callId, bob, 2, 4000e6);
        assertEq(tenor.balanceOfToken(bob, address(weth)), 2e18, "bob weth");
        assertEq(tenor.balanceOfToken(bob, address(usdc)), 0, "bob usdc");
        assertEq(tenor.longOf(callId, bob), 1, "remaining long");
        SeriesState memory s = tenor.seriesState(callId);
        assertEq(s.poolUnderlying, 1e18, "pool u");
        assertEq(s.poolStrike, 4000e6, "pool k");
        assertEq(s.longSupply, 1, "long supply");
    }

    function test_putExerciseDeliversUnderlying() public {
        fund(alice, usdc, 1800e6);
        write(putId, alice, bob, 1);
        fund(bob, weth, 1e18);
        exercise(putId, bob, 1, 1e18);
        assertEq(tenor.balanceOfToken(bob, address(usdc)), 1800e6, "bob usdc");
        assertEq(tenor.seriesState(putId).poolUnderlying, 1e18, "pool u");
    }

    function test_cannotExerciseTwice() public {
        fund(alice, weth, 1e18);
        write(callId, alice, bob, 1);
        fund(bob, usdc, 4000e6);
        exercise(callId, bob, 1, 2000e6);
        Authorization memory a = auth(Op.Exercise, bob, callId, address(0), 1, 2000e6, bob);
        bytes memory sig = signAuth(a);
        vm.expectRevert(abi.encodeWithSelector(TenorBase.InsufficientLong.selector, bob, 1, 0));
        tenor.exercise(a, sig);
    }

    function test_cannotExerciseAfterExpiry() public {
        fund(alice, weth, 1e18);
        write(callId, alice, bob, 1);
        fund(bob, usdc, 2000e6);
        vm.warp(T0 + 30 days);
        Authorization memory a = auth(Op.Exercise, bob, callId, address(0), 1, 2000e6, bob);
        bytes memory sig = signAuth(a);
        vm.expectRevert(abi.encodeWithSelector(TenorBase.SeriesExpired.selector, callId));
        tenor.exercise(a, sig);
    }

    function test_europeanExerciseOnlyInWindow() public {
        SeriesParams memory p = callParams();
        p.exerciseStyle = ExerciseStyle.European;
        bytes32 id = tenor.createSeries(p);
        fund(alice, weth, 1e18);
        write(id, alice, bob, 1);
        fund(bob, usdc, 2000e6);
        Authorization memory a = auth(Op.Exercise, bob, id, address(0), 1, 2000e6, bob);
        bytes memory sig = signAuth(a);
        vm.expectRevert(abi.encodeWithSelector(TenorBase.ExerciseWindowClosed.selector, id));
        tenor.exercise(a, sig);
        vm.warp(p.expiry - 30 minutes);
        a = auth(Op.Exercise, bob, id, address(0), 1, 2000e6, bob);
        tenor.exercise(a, signAuth(a));
        assertEq(tenor.balanceOfToken(bob, address(weth)), 1e18, "settled");
    }

    function test_exerciseSlippageLimitBound() public {
        fund(alice, weth, 1e18);
        write(callId, alice, bob, 1);
        fund(bob, usdc, 2000e6);
        Authorization memory a = auth(Op.Exercise, bob, callId, address(0), 1, 1999e6, bob);
        bytes memory sig = signAuth(a);
        vm.expectRevert(abi.encodeWithSelector(TenorBase.SlippageExceeded.selector, 2000e6, 1999e6));
        tenor.exercise(a, sig);
    }

    function test_cancelReturnsCollateralBeforeExpiry() public {
        fund(alice, weth, 2e18);
        write(callId, alice, alice, 2);
        Authorization memory a = auth(Op.Cancel, alice, callId, address(0), 2, 0, alice);
        tenor.cancel(a, signAuth(a));
        assertEq(tenor.balanceOfToken(alice, address(weth)), 2e18, "returned");
        assertEq(tenor.totalLocked(address(weth)), 0, "unlocked");
    }

    function test_cancelRequiresOffsettingLongs() public {
        fund(alice, weth, 1e18);
        write(callId, alice, bob, 1);
        Authorization memory a = auth(Op.Cancel, alice, callId, address(0), 1, 0, alice);
        bytes memory sig = signAuth(a);
        vm.expectRevert(abi.encodeWithSelector(TenorBase.InsufficientLong.selector, alice, 1, 0));
        tenor.cancel(a, sig);
    }

    function test_expiryReclaimProRataIncludesExerciseProceeds() public {
        fund(alice, weth, 2e18);
        fund(carol, weth, 2e18);
        write(callId, alice, bob, 2);
        write(callId, carol, bob, 2);
        fund(bob, usdc, 2000e6);
        exercise(callId, bob, 1, 2000e6);
        vm.warp(T0 + 31 days);
        Authorization memory a = auth(Op.Reclaim, alice, callId, address(0), 2, 0, alice);
        tenor.reclaim(a, signAuth(a));
        Authorization memory c = auth(Op.Reclaim, carol, callId, address(0), 2, 0, carol);
        tenor.reclaim(c, signAuth(c));
        assertEq(tenor.balanceOfToken(alice, address(weth)), 1.5e18, "alice weth");
        assertEq(tenor.balanceOfToken(alice, address(usdc)), 1000e6, "alice usdc");
        assertEq(tenor.balanceOfToken(carol, address(weth)), 1.5e18, "carol weth");
        assertEq(tenor.totalLocked(address(weth)), 0, "pool empty");
        assertTrue(tenor.seriesState(callId).finalized, "finalized");
    }

    function test_collateralBackingOutstandingCannotBeReclaimedBeforeExpiry() public {
        fund(alice, weth, 1e18);
        write(callId, alice, bob, 1);
        Authorization memory a = auth(Op.Reclaim, alice, callId, address(0), 1, 0, alice);
        bytes memory sig = signAuth(a);
        vm.expectRevert(abi.encodeWithSelector(TenorBase.SeriesNotExpired.selector, callId));
        tenor.reclaim(a, sig);
        Authorization memory w = auth(Op.Withdraw, alice, bytes32(0), address(weth), 1, 0, alice);
        sig = signAuth(w);
        vm.expectRevert(abi.encodeWithSelector(TenorBase.InsufficientBalance.selector, alice, address(weth), 1, 0));
        tenor.withdraw(w, sig);
    }

    function test_transferPositionAndNoTransferAfterExpiry() public {
        fund(alice, weth, 2e18);
        write(callId, alice, alice, 2);
        Authorization memory a = auth(Op.Transfer, alice, callId, address(0), 1, 0, bob);
        tenor.transferPosition(a, signAuth(a));
        assertEq(tenor.longOf(callId, bob), 1, "bob");
        vm.warp(T0 + 30 days);
        a = auth(Op.Transfer, alice, callId, address(0), 1, 0, bob);
        bytes memory sig = signAuth(a);
        vm.expectRevert(abi.encodeWithSelector(TenorBase.SeriesExpired.selector, callId));
        tenor.transferPosition(a, sig);
    }

    function test_withdrawToExternalRecipient() public {
        fund(alice, usdc, 500e6);
        Authorization memory a = auth(Op.Withdraw, alice, bytes32(0), address(usdc), 200e6, 0, carol);
        tenor.withdraw(a, signAuth(a));
        assertEq(usdc.balanceOf(carol), 200e6, "carol");
        assertEq(tenor.balanceOfToken(alice, address(usdc)), 300e6, "rest");
    }
}
