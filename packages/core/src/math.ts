import { OptionType, type SeriesParams } from "./types";

/** Deterministic fixed-point arithmetic mirroring contracts/src/lib/TenorMath.sol. */
export const WAD = 10n ** 18n;

export function mulDiv(a: bigint, b: bigint, d: bigint): bigint {
  if (d === 0n) throw new RangeError("Division by zero");
  if (a < 0n || b < 0n || d < 0n) throw new RangeError("Unsigned arithmetic only");
  return (a * b) / d;
}

export function mulDivUp(a: bigint, b: bigint, d: bigint): bigint {
  const q = mulDiv(a, b, d);
  return (a * b) % d === 0n ? q : q + 1n;
}

export const underlyingNotional = (quantity: bigint, contractSize: bigint) =>
  quantity * contractSize;
export const strikeDown = (underlying: bigint, strikePrice: bigint) =>
  mulDiv(underlying, strikePrice, WAD);
export const strikeUp = (underlying: bigint, strikePrice: bigint) =>
  mulDivUp(underlying, strikePrice, WAD);

/** Collateral locked when writing `quantity` options (puts round up, matching the contract). */
export function collateralFor(p: SeriesParams, quantity: bigint) {
  const notional = underlyingNotional(quantity, p.contractSize);
  return p.optionType === OptionType.Call
    ? { token: p.underlying, amount: notional }
    : { token: p.strikeAsset, amount: strikeUp(notional, p.strikePrice) };
}

/** Assets exchanged when exercising `quantity` options. */
export function exerciseSettlement(p: SeriesParams, quantity: bigint) {
  const notional = underlyingNotional(quantity, p.contractSize);
  return p.optionType === OptionType.Call
    ? {
        payToken: p.strikeAsset,
        pay: strikeUp(notional, p.strikePrice),
        receiveToken: p.underlying,
        receive: notional,
      }
    : {
        payToken: p.underlying,
        pay: notional,
        receiveToken: p.strikeAsset,
        receive: strikeDown(notional, p.strikePrice),
      };
}

/** Pro-rata pool share released to a writer burning `claims` of `shortSupply` (rounded down). */
export function poolShare(
  pool: { underlying: bigint; strike: bigint },
  claims: bigint,
  shortSupply: bigint,
) {
  if (shortSupply === 0n) return { underlying: 0n, strike: 0n };
  return {
    underlying: mulDiv(pool.underlying, claims, shortSupply),
    strike: mulDiv(pool.strike, claims, shortSupply),
  };
}

export interface Leg {
  optionType: OptionType;
  /** Strike as a decimal price of 1 underlying unit in strike-asset units. */
  strike: number;
  /** Positive = long, negative = written (short). Whole contracts. */
  quantity: number;
  /** Underlying units per contract (decimal). */
  contractSize: number;
  /** Premium per contract in strike-asset units, paid (long) or received (short). */
  premium: number;
}

/** Payoff at expiry of one leg at underlying price `s`, net of premium, in strike-asset units. */
export function legPayoff(leg: Leg, s: number): number {
  const intrinsic =
    leg.optionType === OptionType.Call ? Math.max(s - leg.strike, 0) : Math.max(leg.strike - s, 0);
  return leg.quantity * (intrinsic * leg.contractSize - leg.premium);
}

export function portfolioPayoff(legs: Leg[], s: number): number {
  return legs.reduce((sum, leg) => sum + legPayoff(leg, s), 0);
}

/** Payoff curve sampled on [lo, hi]. */
export function payoffCurve(legs: Leg[], lo: number, hi: number, steps = 120) {
  const out: { price: number; pnl: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const price = lo + ((hi - lo) * i) / steps;
    out.push({ price, pnl: portfolioPayoff(legs, price) });
  }
  return out;
}

/** Break-even prices where the expiry payoff crosses zero (linear interpolation between samples). */
export function breakEvens(legs: Leg[], lo: number, hi: number, steps = 2000): number[] {
  const curve = payoffCurve(legs, lo, hi, steps);
  const result: number[] = [];
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1];
    const b = curve[i];
    if (a.pnl === 0) result.push(a.price);
    else if (a.pnl * b.pnl < 0)
      result.push(a.price + ((b.price - a.price) * -a.pnl) / (b.pnl - a.pnl));
  }
  return result;
}

/**
 * Exposure of a portfolio, in underlying units, from enforceable on-chain positions only.
 * Long calls / short puts are long underlying; long puts / short calls are short underlying.
 */
export function maxExposure(legs: Leg[]) {
  let maxDeliverUnderlying = 0;
  let maxReceiveUnderlying = 0;
  for (const leg of legs) {
    const units = Math.abs(leg.quantity) * leg.contractSize;
    const bullish = (leg.optionType === OptionType.Call) === leg.quantity > 0;
    if (bullish) maxReceiveUnderlying += units;
    else maxDeliverUnderlying += units;
  }
  return { maxReceiveUnderlying, maxDeliverUnderlying };
}
