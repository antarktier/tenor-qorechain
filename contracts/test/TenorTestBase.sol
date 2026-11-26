// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {Tenor} from "../src/Tenor.sol";
import {PqcAuth} from "../src/lib/PqcAuth.sol";
import {SeriesParams, Authorization, Order, Op, OptionType, ExerciseStyle} from "../src/lib/TenorTypes.sol";
import {MockQorePQC} from "./mocks/MockQorePQC.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {PQC_VERIFY, PQC_KEY_STATUS, ML_DSA_87} from "../src/interfaces/IQorePQC.sol";

interface TVm {
    function warp(uint256) external;
    function prank(address) external;
    function startPrank(address) external;
    function stopPrank() external;
    function etch(address, bytes calldata) external;
    function expectRevert(bytes calldata) external;
    function expectRevert(bytes4) external;
    function expectRevert() external;
    function chainId(uint256) external;
    function assume(bool) external;
    function addr(uint256) external returns (address);
    function label(address, string calldata) external;
}

/// @dev Local devnet test base. The QoreChain precompiles are replaced by MockQorePQC
///      (clearly labelled, test-only); live ML-DSA-87 verification is exercised on Diana.
abstract contract TenorTestBase {
    TVm internal constant vm = TVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 internal constant WAD = 1e18;

    Tenor internal tenor;
    MockQorePQC internal pqc;
    MockERC20 internal weth; // underlying (18 decimals semantics)
    MockERC20 internal usdc; // strike / premium asset (6 decimals semantics)

    address internal admin = address(0xA11CE);
    address internal alice = address(0xA1);
    address internal bob = address(0xB0B);
    address internal carol = address(0xCA201);
    address internal mallory = address(0xBAD);

    mapping(address => uint256) internal nextNonce;

    uint64 internal constant T0 = 1_800_000_000;

    function setUp() public virtual {
        vm.warp(T0);
        bytes memory code = address(new MockQorePQC()).code;
        vm.etch(PQC_VERIFY, code);
        vm.etch(PQC_KEY_STATUS, code);
        pqc = MockQorePQC(PQC_KEY_STATUS);
        weth = new MockERC20();
        usdc = new MockERC20();
        address[] memory tokens = new address[](2);
        tokens[0] = address(weth);
        tokens[1] = address(usdc);
        tenor = new Tenor(admin, tokens);
        registerKey(admin);
        registerKey(alice);
        registerKey(bob);
        registerKey(carol);
        registerKey(mallory);
    }

    function pubkeyOf(address account) internal pure returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encode("pk", account)));
    }

    function registerKey(address account) internal {
        pqc.setKeyStatus(account, MockQorePQC.KeyStatus(true, ML_DSA_87, pubkeyOf(account), true));
    }

    function signMessage(address account, bytes memory message) internal pure returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encode(pubkeyOf(account), message)));
    }

    function signAuth(Authorization memory auth) internal pure returns (bytes memory) {
        return signMessage(auth.account, PqcAuth.authMessage(auth));
    }

    function signOrder(Order memory order) internal pure returns (bytes memory) {
        return signMessage(order.maker, PqcAuth.orderMessage(order));
    }

    function auth(
        Op op,
        address account,
        bytes32 seriesId,
        address asset,
        uint256 quantity,
        uint256 limit,
        address recipient
    ) internal returns (Authorization memory a) {
        a = Authorization({
            op: op,
            account: account,
            verifyingContract: address(tenor),
            chainId: block.chainid,
            seriesId: seriesId,
            asset: asset,
            quantity: quantity,
            limit: limit,
            recipient: recipient,
            flags: 0,
            nonce: nextNonce[account]++,
            deadline: uint64(block.timestamp + 1 hours)
        });
    }

    function fund(address account, MockERC20 token, uint256 amount) internal {
        token.mint(account, amount);
        vm.prank(account);
        token.approve(address(tenor), amount);
        vm.prank(account);
        tenor.deposit(address(token), amount, account);
    }

    /// @dev 1 option = 1 WETH (1e18), strike 2,000 USDC (6 decimals) => strikePrice = 2000e6 per 1e18.
    function callParams() internal view returns (SeriesParams memory) {
        return
            SeriesParams(
                address(weth), address(usdc), 2000e6, 1e18, T0 + 30 days, OptionType.Call, ExerciseStyle.American
            );
    }

    function putParams() internal view returns (SeriesParams memory) {
        return
            SeriesParams(
                address(weth), address(usdc), 1800e6, 1e18, T0 + 30 days, OptionType.Put, ExerciseStyle.American
            );
    }

    function write(bytes32 id, address writer, address holder, uint256 q) internal {
        Authorization memory a = auth(Op.Write, writer, id, address(0), q, 0, holder);
        tenor.write(a, signAuth(a));
    }

    function exercise(bytes32 id, address holder, uint256 q, uint256 limit) internal {
        Authorization memory a = auth(Op.Exercise, holder, id, address(0), q, limit, holder);
        tenor.exercise(a, signAuth(a));
    }

    function assertEq(uint256 a, uint256 b, string memory why) internal pure {
        if (a != b) revert(string.concat(why, ": ", _u(a), " != ", _u(b)));
    }

    function assertTrue(bool v, string memory why) internal pure {
        if (!v) revert(why);
    }

    function _u(uint256 v) private pure returns (string memory s) {
        if (v == 0) return "0";
        while (v != 0) {
            s = string.concat(string(abi.encodePacked(bytes1(uint8(48 + (v % 10))))), s);
            v /= 10;
        }
    }

    function bound(uint256 x, uint256 lo, uint256 hi) internal pure returns (uint256) {
        if (hi <= lo) return lo;
        return lo + (x % (hi - lo + 1));
    }
}
