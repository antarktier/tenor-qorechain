// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {TenorTestBase} from "./TenorTestBase.sol";
import {Tenor} from "../src/Tenor.sol";
import {TenorMath} from "../src/lib/TenorMath.sol";
import {PqcAuth} from "../src/lib/PqcAuth.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {SeriesParams, SeriesState, OptionType, ExerciseStyle, Authorization, Op} from "../src/lib/TenorTypes.sol";

interface HVm {
    function warp(uint256) external;
    function prank(address) external;
}

/// @notice Stateful handler driving random lifecycle actions through PQC-authorized entry points.
contract TenorHandler {
    HVm internal constant vm = HVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    Tenor public tenor;
    MockERC20 public weth;
    MockERC20 public usdc;
    bytes32[] public ids;
    address[3] public actors = [address(0xA1), address(0xB0B), address(0xCA201)];
    mapping(address => uint256) public nonce;
    uint256 public calls;

    constructor(Tenor t, MockERC20 w, MockERC20 u, bytes32[] memory seriesIds) {
        tenor = t;
        weth = w;
        usdc = u;
        ids = seriesIds;
    }

    function _auth(Op op, address account, bytes32 id, address asset, uint256 q, uint256 limit, address to)
        internal
        returns (Authorization memory a, bytes memory sig)
    {
        a = Authorization(
            op,
            account,
            address(tenor),
            block.chainid,
            id,
            asset,
            q,
            limit,
            to,
            0,
            nonce[account]++,
            uint64(block.timestamp + 1 hours)
        );
        bytes memory pk = abi.encodePacked(keccak256(abi.encode("pk", account)));
        sig = abi.encodePacked(keccak256(abi.encode(pk, PqcAuth.authMessage(a))));
    }

    function _actor(uint256 s) internal view returns (address) {
        return actors[s % 3];
    }

    function _id(uint256 s) internal view returns (bytes32) {
        return ids[s % ids.length];
    }

    function deposit(uint256 actorSeed, uint256 amount, bool strike) external {
        address a = _actor(actorSeed);
        MockERC20 t = strike ? usdc : weth;
        amount = 1 + amount % (strike ? 1e12 : 1e20);
        t.mint(a, amount);
        vm.prank(a);
        t.approve(address(tenor), amount);
        vm.prank(a);
        tenor.deposit(address(t), amount, a);
        calls++;
    }

    function write(uint256 actorSeed, uint256 holderSeed, uint256 idSeed, uint256 q) external {
        (Authorization memory a, bytes memory sig) =
            _auth(Op.Write, _actor(actorSeed), _id(idSeed), address(0), 1 + q % 5, 0, _actor(holderSeed));
        try tenor.write(a, sig) {
            calls++;
        } catch {}
    }

    function exercise(uint256 actorSeed, uint256 idSeed, uint256 q) external {
        (Authorization memory a, bytes memory sig) = _auth(
            Op.Exercise, _actor(actorSeed), _id(idSeed), address(0), 1 + q % 3, type(uint256).max, _actor(actorSeed)
        );
        try tenor.exercise(a, sig) {
            calls++;
        } catch {}
    }

    function cancel(uint256 actorSeed, uint256 idSeed, uint256 q) external {
        (Authorization memory a, bytes memory sig) =
            _auth(Op.Cancel, _actor(actorSeed), _id(idSeed), address(0), 1 + q % 3, 0, _actor(actorSeed));
        try tenor.cancel(a, sig) {
            calls++;
        } catch {}
    }

    function transfer(uint256 fromSeed, uint256 toSeed, uint256 idSeed, uint256 q) external {
        (Authorization memory a, bytes memory sig) =
            _auth(Op.Transfer, _actor(fromSeed), _id(idSeed), address(0), 1 + q % 3, 0, _actor(toSeed));
        try tenor.transferPosition(a, sig) {
            calls++;
        } catch {}
    }

    function reclaim(uint256 actorSeed, uint256 idSeed, uint256 q) external {
        (Authorization memory a, bytes memory sig) =
            _auth(Op.Reclaim, _actor(actorSeed), _id(idSeed), address(0), 1 + q % 5, 0, _actor(actorSeed));
        try tenor.reclaim(a, sig) {
            calls++;
        } catch {}
    }

    function withdraw(uint256 actorSeed, uint256 amount, bool strike) external {
        address who = _actor(actorSeed);
        address token = strike ? address(usdc) : address(weth);
        uint256 bal = tenor.balanceOfToken(who, token);
        if (bal == 0) return;
        (Authorization memory a, bytes memory sig) =
            _auth(Op.Withdraw, who, bytes32(0), token, 1 + amount % bal, 0, who);
        tenor.withdraw(a, sig);
        calls++;
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + secs % 3 days);
    }

    function idsLength() external view returns (uint256) {
        return ids.length;
    }
}

/// @notice Stateful invariants: collateral sufficiency, asset conservation and supply accounting.
contract TenorInvariantTest is TenorTestBase {
    TenorHandler handler;
    bytes32[] seriesIds;

    function setUp() public override {
        super.setUp();
        seriesIds.push(tenor.createSeries(callParams()));
        seriesIds.push(tenor.createSeries(putParams()));
        SeriesParams memory odd = SeriesParams(
            address(weth), address(usdc), 1234567, 3e17 + 7, T0 + 10 days, OptionType.Put, ExerciseStyle.American
        );
        seriesIds.push(tenor.createSeries(odd));
        handler = new TenorHandler(tenor, weth, usdc, seriesIds);
    }

    function targetContracts() public view returns (address[] memory t) {
        t = new address[](1);
        t[0] = address(handler);
    }

    /// C1: every outstanding (unexercised, unexpired) long is fully backed by its series pool.
    function invariant_outstandingObligationsFullyCollateralized() public view {
        for (uint256 i; i < seriesIds.length; ++i) {
            SeriesParams memory p = tenor.seriesParams(seriesIds[i]);
            SeriesState memory s = tenor.seriesState(seriesIds[i]);
            if (s.finalized) continue;
            uint256 notional = s.longSupply * p.contractSize;
            if (p.optionType == OptionType.Call) {
                assertTrue(s.poolUnderlying >= notional, "call backing");
            } else {
                assertTrue(s.poolStrike >= TenorMath.strikeUp(notional, p.strikePrice), "put backing");
            }
            assertTrue(s.shortSupply >= s.longSupply, "short >= long");
        }
    }

    /// C2: token balances held by the contract equal free + locked ledgers (no asset creation or loss).
    function invariant_assetConservation() public view {
        assertEq(
            weth.balanceOf(address(tenor)), tenor.totalFree(address(weth)) + tenor.totalLocked(address(weth)), "weth"
        );
        assertEq(
            usdc.balanceOf(address(tenor)), tenor.totalFree(address(usdc)) + tenor.totalLocked(address(usdc)), "usdc"
        );
    }

    /// C3: supply accounting: written = outstanding + exercised + cancelled + expired.
    function invariant_supplyAccounting() public view {
        for (uint256 i; i < seriesIds.length; ++i) {
            SeriesState memory s = tenor.seriesState(seriesIds[i]);
            if (s.finalized) continue;
            assertEq(s.totalWritten, s.longSupply + s.totalExercised + s.totalCancelled, "supply");
        }
    }

    /// C4: pools sum to the global locked ledger.
    function invariant_poolsMatchLocked() public view {
        uint256 u;
        uint256 k;
        for (uint256 i; i < seriesIds.length; ++i) {
            SeriesState memory s = tenor.seriesState(seriesIds[i]);
            u += s.poolUnderlying;
            k += s.poolStrike;
        }
        assertEq(u, tenor.totalLocked(address(weth)), "u locked");
        assertEq(k, tenor.totalLocked(address(usdc)), "k locked");
    }
}
