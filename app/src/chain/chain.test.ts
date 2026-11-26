import { describe, expect, it } from "vite-plus/test";
import {
  blackScholes,
  breakevens,
  extremes,
  impliedVol,
  legPayoff,
  normCdf,
  portfolioPayoff,
  type Leg,
} from "./analytics";
import { encodeAuthorization, freshNonce, orderHash, seriesIdOf, signedMessage } from "./encode";
import {
  collateralFor,
  exerciseAmounts,
  formatUnits,
  mulDivUp,
  parseUnits,
  poolShare,
  strikeToWad,
  wadToStrike,
} from "./math";
import { orderFromWire, orderToWire } from "./orders";
import { Op, type Order, type SeriesParams } from "./types";
import { base64ToHex, mockPqSignature } from "./wallet";

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const C = "0x3333333333333333333333333333333333333333";
const put: SeriesParams = {
  underlying: A,
  strikeAsset: B,
  strikePrice: 2000n * 10n ** 18n,
  contractSize: 1_000_000n,
  expiry: 1767225600n,
  optionType: 1,
  exerciseStyle: 0,
};

describe("encoding matches Solidity (reference values from `cast`)", () => {
  it("derives the same series id as SeriesFactory.seriesIdOf", () => {
    expect(seriesIdOf(put)).toBe(
      "0xbbe075fe2fe982c3c8954ce91557acb4dd6eef681306381428b9788c04b4d2b2",
    );
  });

  it("hashes orders like PqcAuth.orderHash, prefix included", () => {
    const order: Order = {
      maker: A,
      verifyingContract: C,
      chainId: 9800n,
      seriesId: "0x00000000000000000000000000000000000000000000000000000000000000aa",
      isBuy: true,
      writeOnFill: false,
      quantity: 5n,
      premiumPerOption: 12345n,
      premiumToken: B,
      nonce: 77n,
      deadline: 1767225600n,
    };
    expect(orderHash(order)).toBe(
      "0x1bfa1675c20696c78ca39da76e76c6c793073796f6fe417b8d931c20dcc052bb",
    );
    expect(orderFromWire(JSON.parse(JSON.stringify(orderToWire(order))))).toEqual(order);
  });

  it("prefixes signed messages with the Diana QoreSign domain", () => {
    expect(signedMessage("0xabcd")).toBe(
      "0x716f7265636861696e2d6d73672d76317c716f7265636861696e2d6469616e617cabcd",
    );
    const data = encodeAuthorization({
      op: Op.Exercise,
      account: A,
      verifyingContract: C,
      chainId: 9800n,
      seriesId: "0x00000000000000000000000000000000000000000000000000000000000000aa",
      asset: B,
      quantity: 1n,
      limit: 2n,
      recipient: A,
      flags: 0n,
      nonce: 3n,
      deadline: 4n,
    });
    // string offset + 12 static words + string length + string body
    expect((data.length - 2) / 2).toBe(32 * 15);
  });

  it("builds 32-byte mock signatures and decodes base64 ML-DSA signatures", () => {
    expect(mockPqSignature("0x01", "0x02")).toMatch(/^0x[0-9a-f]{64}$/);
    expect(base64ToHex("AQID")).toBe("0x010203");
  });

  it("never reuses a nonce below the on-chain floor", () => {
    expect(freshNonce(0n, 1000)).toBeGreaterThanOrEqual(1_000_000_000n);
    expect(freshNonce(10n ** 30n, 1000)).toBeGreaterThanOrEqual(10n ** 30n);
  });
});

describe("fixed-point mirror of TenorMath", () => {
  it("locks underlying for calls and rounded-up strike for puts", () => {
    expect(collateralFor({ ...put, optionType: 0 }, 3n)).toEqual({
      token: "underlying",
      amount: 3_000_000n,
    });
    expect(collateralFor(put, 3n)).toEqual({ token: "strike", amount: 6_000_000_000n });
    expect(collateralFor({ ...put, strikePrice: 1n, contractSize: 3n }, 1n).amount).toBe(1n);
  });

  it("rounds exercise in favour of the pool", () => {
    const odd = { ...put, strikePrice: 333_333_333_333_333_333n, contractSize: 1n };
    expect(exerciseAmounts({ ...odd, optionType: 0 }, 1n)).toMatchObject({
      paid: 1n,
      received: 1n,
    });
    expect(exerciseAmounts(odd, 1n)).toMatchObject({ paid: 1n, received: 0n });
    expect(mulDivUp(10n, 1n, 3n)).toBe(4n);
  });

  it("pays a pro-rata pool share rounded down", () => {
    const state = {
      exists: true,
      longSupply: 0n,
      shortSupply: 3n,
      poolUnderlying: 10n,
      poolStrike: 0n,
      totalWritten: 3n,
      totalExercised: 0n,
      totalCancelled: 0n,
      finalized: false,
    };
    expect(poolShare(state, 1n)).toEqual({ underlying: 3n, strike: 0n });
    expect(poolShare({ ...state, shortSupply: 0n }, 1n)).toEqual({ underlying: 0n, strike: 0n });
  });

  it("converts human strikes to WAD and back across decimals", () => {
    const wad = strikeToWad("2000.5", 18, 6);
    expect(wad).toBe(2000_500_000n);
    expect(wadToStrike(wad, 18, 6)).toBeCloseTo(2000.5, 9);
    expect(strikeToWad("2", 6, 6)).toBe(2n * 10n ** 18n);
  });

  it("parses and formats token amounts", () => {
    expect(parseUnits("1.25", 6)).toBe(1_250_000n);
    expect(() => parseUnits("1.1234567", 6)).toThrow("at most 6");
    expect(() => parseUnits("-1", 6)).toThrow();
    expect(formatUnits(1_234_567_890n, 6)).toBe("1,234.5678");
    expect(formatUnits(-1_500_000n, 6)).toBe("−1.5");
    expect(formatUnits(1n, 6)).toBe("<0.0001");
    expect(formatUnits(0n, 6)).toBe("0");
  });
});

describe("analytics", () => {
  const longCall: Leg = {
    kind: "call",
    side: "long",
    strike: 100,
    size: 1,
    quantity: 2,
    premium: 5,
  };
  const shortPut: Leg = {
    kind: "put",
    side: "short",
    strike: 90,
    size: 1,
    quantity: 1,
    premium: 3,
  };

  it("computes expiry payoffs per leg and portfolio", () => {
    expect(legPayoff(longCall, 120)).toBe(30);
    expect(legPayoff(longCall, 80)).toBe(-10);
    expect(legPayoff(shortPut, 80)).toBe(-7);
    expect(portfolioPayoff([longCall, shortPut], 100)).toBe(-7);
  });

  it("finds breakevens and bounded/unbounded extremes", () => {
    const [be] = breakevens([longCall]);
    expect(be).toBeCloseTo(105, 1);
    expect(extremes([longCall])).toEqual({ max: Infinity, min: -10 });
    expect(extremes([{ ...longCall, side: "short" }]).min).toBe(-Infinity);
    expect(extremes([shortPut]).max).toBeCloseTo(3);
  });

  it("finds zero-payoff thresholds at strikes and roots outside the chart range", () => {
    expect(breakevens([{ ...longCall, premium: 0 }])).toEqual([100]);
    expect(breakevens([{ ...longCall, premium: 180 }])).toEqual([280]);
    expect(breakevens([longCall, { ...longCall, side: "short" }])).toEqual([]);
  });

  it("prices with Black–Scholes and inverts implied volatility", () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 6);
    expect(normCdf(1.96)).toBeCloseTo(0.975, 3);
    const call = blackScholes("call", 100, 100, 1, 0.2);
    expect(call.price).toBeCloseTo(7.9656, 3);
    expect(call.delta).toBeCloseTo(0.5398, 3);
    const p = blackScholes("put", 100, 100, 1, 0.2);
    expect(call.price - p.price).toBeCloseTo(0, 6);
    expect(impliedVol("call", call.price, 100, 100, 1)).toBeCloseTo(0.2, 4);
    expect(impliedVol("call", 0, 100, 100, 1)).toBeNull();
    expect(blackScholes("put", 80, 100, 0, 0.2)).toMatchObject({ price: 20, delta: -1 });
  });
});
