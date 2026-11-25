import { describe, expect, it } from "vite-plus/test";
import { pqKeyFromSeed } from "@qorechain/qoresign";
import { bytesToHex, concat, stringToHex, zeroAddress, type Address } from "viem";
import {
  authorizationMessage,
  breakEvens,
  collateralFor,
  encodeAuthorization,
  EVM_CHAIN_ID,
  ExerciseStyle,
  exerciseSettlement,
  greeks,
  impliedVol,
  maxExposure,
  MESSAGE_PREFIX,
  mulDiv,
  mulDivUp,
  Op,
  OptionType,
  orderHash,
  payoffCurve,
  poolShare,
  price,
  seriesId,
  type Authorization,
  type SeriesParams,
} from "../src/index";
import { pqMessage, signAuthorization, verifyPayload } from "../src/sign";

const weth = "0x00000000000000000000000000000000000000e1" as Address;
const usdc = "0x00000000000000000000000000000000000000c6" as Address;
const call: SeriesParams = {
  underlying: weth,
  strikeAsset: usdc,
  strikePrice: 2000_000000n,
  contractSize: 10n ** 18n,
  expiry: 1_800_000_000n,
  optionType: OptionType.Call,
  exerciseStyle: ExerciseStyle.American,
};

const auth = (over: Partial<Authorization> = {}): Authorization => ({
  op: Op.Exercise,
  account: "0x00000000000000000000000000000000000000a1",
  verifyingContract: "0x0000000000000000000000000000000000007e40",
  chainId: EVM_CHAIN_ID,
  seriesId: seriesId(call),
  asset: zeroAddress,
  quantity: 2n,
  limit: 4000_000000n,
  recipient: "0x00000000000000000000000000000000000000a1",
  flags: 0n,
  nonce: 7n,
  deadline: 1_799_000_000n,
  ...over,
});

describe("fixed-point arithmetic", () => {
  it("rounds toward the pool", () => {
    expect(mulDiv(7n, 3n, 2n)).toBe(10n);
    expect(mulDivUp(7n, 3n, 2n)).toBe(11n);
    expect(mulDivUp(6n, 3n, 2n)).toBe(9n);
  });
  it("computes collateral and settlement for calls and puts", () => {
    expect(collateralFor(call, 3n)).toEqual({ token: weth, amount: 3n * 10n ** 18n });
    const put = {
      ...call,
      optionType: OptionType.Put,
      strikePrice: 1800_000000n,
      contractSize: 3n * 10n ** 17n + 7n,
    };
    const c = collateralFor(put, 1n);
    const s = exerciseSettlement(put, 1n);
    expect(c.amount).toBeGreaterThanOrEqual(s.receive);
    expect(c.amount - s.receive).toBeLessThanOrEqual(1n);
  });
  it("splits pools pro rata and rounds down", () => {
    expect(poolShare({ underlying: 10n, strike: 7n }, 1n, 3n)).toEqual({
      underlying: 3n,
      strike: 2n,
    });
    expect(poolShare({ underlying: 10n, strike: 7n }, 0n, 0n)).toEqual({
      underlying: 0n,
      strike: 0n,
    });
  });
});

describe("payoff and exposure", () => {
  const longCall = {
    optionType: OptionType.Call,
    strike: 2000,
    quantity: 1,
    contractSize: 1,
    premium: 100,
  };
  it("finds the long call break-even", () => {
    const [be] = breakEvens([longCall], 1000, 3000);
    expect(be).toBeCloseTo(2100, 0);
    expect(payoffCurve([longCall], 1000, 3000, 2).map((p) => p.pnl)).toEqual([-100, -100, 900]);
  });
  it("classifies exposure direction", () => {
    expect(
      maxExposure([longCall, { ...longCall, optionType: OptionType.Put, quantity: -2 }]),
    ).toEqual({
      maxReceiveUnderlying: 3,
      maxDeliverUnderlying: 0,
    });
  });
});

describe("analytical pricing (display only)", () => {
  const input = { optionType: OptionType.Call, spot: 100, strike: 100, t: 1, vol: 0.2, rate: 0.05 };
  it("matches textbook Black-Scholes and put-call parity", () => {
    expect(price(input)).toBeCloseTo(10.4506, 3);
    const put = price({ ...input, optionType: OptionType.Put });
    expect(price(input) - put).toBeCloseTo(100 - 100 * Math.exp(-0.05), 6);
    expect(greeks(input).delta).toBeCloseTo(0.6368, 3);
  });
  it("recovers implied volatility", () => {
    const { vol: _v, ...rest } = input;
    expect(impliedVol(rest, price(input))).toBeCloseTo(0.2, 5);
    expect(impliedVol(rest, 1000)).toBeUndefined();
  });
});

describe("authorization encoding and ML-DSA-87", () => {
  it("prefixes messages exactly like the contract", () => {
    const a = auth();
    expect(authorizationMessage(a)).toBe(
      concat([stringToHex(MESSAGE_PREFIX), encodeAuthorization(a)]),
    );
    expect(bytesToHex(pqMessage(encodeAuthorization(a)))).toBe(authorizationMessage(a));
  });
  it("produces distinct order hashes per field", () => {
    const base = {
      maker: weth,
      verifyingContract: usdc,
      chainId: EVM_CHAIN_ID,
      seriesId: seriesId(call),
      isBuy: false,
      writeOnFill: true,
      quantity: 5n,
      premiumPerOption: 100n,
      premiumToken: usdc,
      nonce: 1n,
      deadline: 2n,
    };
    expect(orderHash(base)).not.toBe(orderHash({ ...base, nonce: 2n }));
  });
  it("signs with a real ML-DSA-87 key and rejects tampering", () => {
    const key = pqKeyFromSeed(new Uint8Array(32).fill(7));
    const a = auth();
    const sig = signAuthorization(a, key.secretKey);
    expect((sig.length - 2) / 2).toBe(4627);
    expect(verifyPayload(encodeAuthorization(a), sig, key.publicKey)).toBe(true);
    expect(verifyPayload(encodeAuthorization(auth({ recipient: weth })), sig, key.publicKey)).toBe(
      false,
    );
  });
});
