// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {TenorTestBase} from "./TenorTestBase.sol";
import {TenorBase} from "../src/modules/TenorBase.sol";
import {TradingEngine} from "../src/modules/TradingEngine.sol";
import {PqcAuth} from "../src/lib/PqcAuth.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {Authorization, Order, Op} from "../src/lib/TenorTypes.sol";

contract TenorAuthTradingTest is TenorTestBase {
    bytes32 callId;

    function setUp() public override {
        super.setUp();
        callId = tenor.createSeries(callParams());
    }

    function _order(address maker, bool isBuy, bool writeOnFill, uint256 q, uint256 premium)
        internal
        returns (Order memory o)
    {
        o = Order(maker, address(tenor), block.chainid, callId, isBuy, writeOnFill, q, premium, address(usdc), nextNonce[maker]++, uint64(block.timestamp + 1 days));
    }

    function _fillAuth(address taker, Order memory o, uint256 q, address recipient, uint256 flags)
        internal
        returns (Authorization memory a)
    {
        a = auth(Op.Fill, taker, callId, address(usdc), q, uint256(PqcAuth.orderHash(o)), recipient);
        a.flags = flags;
    }

    // ----- authorization -----

    function test_forgedSignatureRejected() public {
        fund(alice, weth, 1e18);
        Authorization memory a = auth(Op.Write, alice, callId, address(0), 1, 0, alice);
        bytes memory sig = signAuth(a);
        sig[0] = sig[0] ^ 0x01;
        vm.expectRevert(abi.encodeWithSelector(PqcAuth.InvalidPqcSignature.selector, alice));
        tenor.write(a, sig);
    }

    function test_malloryCannotRedirectAliceWithdrawal() public {
        fund(alice, usdc, 100e6);
        Authorization memory a = auth(Op.Withdraw, alice, bytes32(0), address(usdc), 100e6, 0, alice);
        bytes memory sig = signAuth(a);
        a.recipient = mallory; // tamper with the bound recipient
        vm.expectRevert(abi.encodeWithSelector(PqcAuth.InvalidPqcSignature.selector, alice));
        tenor.withdraw(a, sig);
    }

    function test_malloryCannotExerciseWithOwnKeyOnAlicesPosition() public {
        fund(alice, weth, 1e18);
        write(callId, alice, alice, 1);
        Authorization memory a = auth(Op.Exercise, alice, callId, address(0), 1, 2000e6, mallory);
        bytes memory sig = signMessage(mallory, PqcAuth.authMessage(a));
        vm.expectRevert(abi.encodeWithSelector(PqcAuth.InvalidPqcSignature.selector, alice));
        tenor.exercise(a, sig);
    }

    function test_replayRejected() public {
        fund(alice, weth, 2e18);
        Authorization memory a = auth(Op.Write, alice, callId, address(0), 1, 0, alice);
        bytes memory sig = signAuth(a);
        tenor.write(a, sig);
        vm.expectRevert(abi.encodeWithSelector(TenorBase.NonceUsed.selector, alice, a.nonce));
        tenor.write(a, sig);
    }

    function test_crossOperationReplayRejected() public {
        fund(alice, weth, 1e18);
        Authorization memory a = auth(Op.Write, alice, callId, address(0), 1, 0, alice);
        bytes memory sig = signAuth(a);
        vm.expectRevert(abi.encodeWithSelector(TenorBase.WrongOperation.selector, Op.Cancel, Op.Write));
        tenor.cancel(a, sig);
    }

    function test_wrongChainContractAndExpiryRejected() public {
        Authorization memory a = auth(Op.Write, alice, callId, address(0), 1, 0, alice);
        a.chainId = 1;
        bytes memory sig = signAuth(a);
        vm.expectRevert(TenorBase.WrongChain.selector);
        tenor.write(a, sig);
        a = auth(Op.Write, alice, callId, address(0), 1, 0, alice);
        a.verifyingContract = address(0x1234);
        sig = signAuth(a);
        vm.expectRevert(TenorBase.WrongContract.selector);
        tenor.write(a, sig);
        a = auth(Op.Write, alice, callId, address(0), 1, 0, alice);
        sig = signAuth(a);
        vm.warp(block.timestamp + 2 hours);
        vm.expectRevert(TenorBase.AuthorizationExpired.selector);
        tenor.write(a, sig);
    }

    function test_unprovenKeyRejected() public {
        address eve = address(0xE7E);
        Authorization memory a = auth(Op.Write, eve, callId, address(0), 1, 0, eve);
        bytes memory sig = signAuth(a);
        vm.expectRevert(abi.encodeWithSelector(PqcAuth.PqcKeyNotProven.selector, eve));
        tenor.write(a, sig);
    }

    function test_raiseMinNonceInvalidatesPending() public {
        fund(alice, weth, 1e18);
        Authorization memory pending = auth(Op.Write, alice, callId, address(0), 1, 0, alice);
        bytes memory sig = signAuth(pending);
        Authorization memory bump = auth(Op.BumpNonce, alice, bytes32(0), address(0), 10, 0, alice);
        tenor.raiseMinNonce(bump, signAuth(bump));
        vm.expectRevert(abi.encodeWithSelector(TenorBase.NonceTooLow.selector, alice, pending.nonce));
        tenor.write(pending, sig);
    }

    function test_tokenGovernanceRequiresOwnerPqc() public {
        MockERC20 dai = new MockERC20();
        Authorization memory a = auth(Op.ApproveToken, mallory, bytes32(0), address(dai), 1, 0, mallory);
        bytes memory sig = signAuth(a);
        vm.expectRevert(TenorBase.NotOwner.selector);
        tenor.setTokenApproval(a, sig);
        a = auth(Op.ApproveToken, admin, bytes32(0), address(dai), 1, 0, admin);
        tenor.setTokenApproval(a, signAuth(a));
        assertTrue(tenor.approvedToken(address(dai)), "approved");
    }

    function test_feeOnTransferTokenRejected() public {
        MockERC20 fee = new MockERC20();
        Authorization memory a = auth(Op.ApproveToken, admin, bytes32(0), address(fee), 1, 0, admin);
        tenor.setTokenApproval(a, signAuth(a));
        fee.setBehavior(MockERC20.Behavior.Fee);
        fee.mint(alice, 10);
        vm.prank(alice);
        fee.approve(address(tenor), 10);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(TenorBase.UnsupportedTokenBehaviour.selector, address(fee)));
        tenor.deposit(address(fee), 10, alice);
    }

    // ----- trading -----

    function test_primaryIssuanceSellOrderPartialFills() public {
        fund(alice, weth, 5e18);
        fund(bob, usdc, 1000e6);
        Order memory o = _order(alice, false, true, 5, 100e6);
        bytes memory makerSig = signOrder(o);
        Authorization memory a = _fillAuth(bob, o, 3, bob, 0);
        tenor.fillOrder(o, makerSig, a, signAuth(a));
        assertEq(tenor.longOf(callId, bob), 3, "bob longs");
        assertEq(tenor.shortOf(callId, alice), 3, "alice short");
        assertEq(tenor.balanceOfToken(alice, address(usdc)), 300e6, "premium");
        a = _fillAuth(bob, o, 3, bob, 0);
        bytes memory sig = signAuth(a);
        vm.expectRevert(abi.encodeWithSelector(TradingEngine.OrderOverfilled.selector, PqcAuth.orderHash(o), 2));
        tenor.fillOrder(o, makerSig, a, sig);
        a = _fillAuth(bob, o, 2, bob, 0);
        tenor.fillOrder(o, makerSig, a, signAuth(a));
        assertEq(tenor.filled(PqcAuth.orderHash(o)), 5, "filled");
    }

    function test_secondarySaleOfExistingLongs() public {
        fund(alice, weth, 2e18);
        write(callId, alice, bob, 2);
        fund(carol, usdc, 500e6);
        Order memory o = _order(bob, false, false, 2, 150e6);
        bytes memory makerSig = signOrder(o);
        Authorization memory a = _fillAuth(carol, o, 2, carol, 0);
        tenor.fillOrder(o, makerSig, a, signAuth(a));
        assertEq(tenor.longOf(callId, carol), 2, "carol");
        assertEq(tenor.balanceOfToken(bob, address(usdc)), 300e6, "bob premium");
    }

    function test_buyOrderFilledByWritingTaker() public {
        fund(bob, usdc, 1000e6);
        fund(alice, weth, 2e18);
        Order memory o = _order(bob, true, false, 2, 120e6);
        bytes memory makerSig = signOrder(o);
        Authorization memory a = _fillAuth(alice, o, 2, alice, 1);
        tenor.fillOrder(o, makerSig, a, signAuth(a));
        assertEq(tenor.longOf(callId, bob), 2, "bob longs");
        assertEq(tenor.shortOf(callId, alice), 2, "alice short");
        assertEq(tenor.balanceOfToken(alice, address(usdc)), 240e6, "premium");
    }

    function test_cancelledAndExpiredOrdersRejected() public {
        fund(alice, weth, 1e18);
        fund(bob, usdc, 1000e6);
        Order memory o = _order(alice, false, true, 1, 100e6);
        bytes memory makerSig = signOrder(o);
        bytes32 h = PqcAuth.orderHash(o);
        Authorization memory c = auth(Op.CancelOrder, alice, bytes32(0), address(0), 0, uint256(h), alice);
        tenor.cancelOrder(o, c, signAuth(c));
        Authorization memory a = _fillAuth(bob, o, 1, bob, 0);
        bytes memory sig = signAuth(a);
        vm.expectRevert(abi.encodeWithSelector(TradingEngine.OrderCancelled.selector, h));
        tenor.fillOrder(o, makerSig, a, sig);

        Order memory o2 = _order(alice, false, true, 1, 100e6);
        makerSig = signOrder(o2);
        vm.warp(block.timestamp + 2 days);
        a = _fillAuth(bob, o2, 1, bob, 0);
        sig = signAuth(a);
        vm.expectRevert(abi.encodeWithSelector(TradingEngine.OrderExpired.selector, PqcAuth.orderHash(o2)));
        tenor.fillOrder(o2, makerSig, a, sig);
    }

    function test_fillIsAtomicWhenPremiumMissing() public {
        fund(alice, weth, 1e18);
        Order memory o = _order(alice, false, true, 1, 100e6);
        bytes memory makerSig = signOrder(o);
        Authorization memory a = _fillAuth(bob, o, 1, bob, 0);
        bytes memory sig = signAuth(a);
        vm.expectRevert(abi.encodeWithSelector(TenorBase.InsufficientBalance.selector, bob, address(usdc), 100e6, 0));
        tenor.fillOrder(o, makerSig, a, sig);
        assertEq(tenor.balanceOfToken(alice, address(weth)), 1e18, "collateral untouched");
        assertEq(tenor.longOf(callId, bob), 0, "no longs");
    }

    function test_forgedMakerOrderRejected() public {
        fund(alice, weth, 1e18);
        fund(bob, usdc, 1000e6);
        Order memory o = _order(alice, false, true, 1, 100e6);
        bytes memory makerSig = signMessage(mallory, PqcAuth.orderMessage(o));
        Authorization memory a = _fillAuth(bob, o, 1, bob, 0);
        bytes memory sig = signAuth(a);
        vm.expectRevert(abi.encodeWithSelector(PqcAuth.InvalidPqcSignature.selector, alice));
        tenor.fillOrder(o, makerSig, a, sig);
    }
}
