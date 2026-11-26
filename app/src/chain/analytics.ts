/**
 * Analytical models for the trading terminal. Nothing here affects settlement: the contract
 * settles physically at the strike and never reads a market price. Spot and volatility are
 * user inputs, shown with the results so the assumption is always visible.
 */

export type Side = "long" | "short";
export type Kind = "call" | "put";

export interface Leg {
  kind: Kind;
  side: Side;
  /** Strike asset per whole underlying token. */
  strike: number;
  /** Whole underlying tokens per option. */
  size: number;
  quantity: number;
  /** Premium per option in strike-asset tokens; 0 when unknown or paid in another token. */
  premium: number;
}

/** Profit or loss of one leg at expiry, in strike-asset tokens, if exercised rationally at spot `s`. */
export function legPayoff(leg: Leg, s: number): number {
  const intrinsic = leg.kind === "call" ? Math.max(s - leg.strike, 0) : Math.max(leg.strike - s, 0);
  const perOption = intrinsic * leg.size - leg.premium;
  return (leg.side === "long" ? perOption : -perOption) * leg.quantity;
}

export const portfolioPayoff = (legs: Leg[], s: number) =>
  legs.reduce((sum, leg) => sum + legPayoff(leg, s), 0);

/** Spot grid covering every strike with margin on both sides. */
export function spotGrid(legs: Leg[], points = 161): number[] {
  const strikes = legs.map((l) => l.strike).filter((k) => k > 0);
  if (!strikes.length) return [];
  const hi = Math.max(...strikes) * 1.6;
  const lo = Math.max(0, Math.min(...strikes) * 0.4);
  return Array.from({ length: points }, (_, i) => lo + ((hi - lo) * i) / (points - 1));
}

function payoffKnots(legs: Leg[]): number[] {
  return [...new Set([0, ...legs.map((leg) => leg.strike)])].sort((a, b) => a - b);
}

function tailSlope(legs: Leg[]): number {
  return legs.reduce(
    (sum, l) => sum + (l.kind === "call" ? (l.side === "long" ? 1 : -1) * l.size * l.quantity : 0),
    0,
  );
}

/** Roots and boundaries of flat zero-payoff intervals. */
export function breakevens(legs: Leg[]): number[] {
  const knots = payoffKnots(legs);
  const out = new Set<number>();
  for (let i = 1; i < knots.length; i++) {
    const [lo, hi] = [knots[i - 1], knots[i]];
    const a = portfolioPayoff(legs, lo);
    const b = portfolioPayoff(legs, hi);
    if (a === b) continue;
    if (a === 0 || b === 0 || a * b < 0) out.add(lo - ((hi - lo) * a) / (b - a));
  }
  const last = knots[knots.length - 1];
  const slope = tailSlope(legs);
  if (slope !== 0) {
    const root = last - portfolioPayoff(legs, last) / slope;
    if (root >= last) out.add(root);
  }
  return [...out];
}

export function extremes(legs: Leg[]) {
  const values = payoffKnots(legs).map((spot) => portfolioPayoff(legs, spot));
  const slope = tailSlope(legs);
  return {
    max: slope > 0 ? Infinity : Math.max(...values),
    min: slope < 0 ? -Infinity : Math.min(...values),
  };
}

// ----- Black–Scholes (no dividends, continuous rate) -----

/** Standard normal CDF (Abramowitz–Stegun 7.1.26 erf, |error| < 1.5e-7). */
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.3275911 * (Math.abs(x) / Math.SQRT2));
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-(x * x) / 2);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

const normPdf = (x: number) => Math.exp(-(x * x) / 2) / Math.sqrt(2 * Math.PI);

export interface Greeks {
  price: number;
  delta: number;
  gamma: number;
  /** Price change per 1 volatility point (0.01). */
  vega: number;
  /** Price change per calendar day. */
  theta: number;
}

/** Per one unit of underlying. `t` in years, `vol` and `rate` as decimals. */
export function blackScholes(
  kind: Kind,
  spot: number,
  strike: number,
  t: number,
  vol: number,
  rate = 0,
): Greeks {
  if (t <= 0 || vol <= 0) {
    const intrinsic = kind === "call" ? Math.max(spot - strike, 0) : Math.max(strike - spot, 0);
    const itm = kind === "call" ? spot > strike : spot < strike;
    return {
      price: intrinsic,
      delta: itm ? (kind === "call" ? 1 : -1) : 0,
      gamma: 0,
      vega: 0,
      theta: 0,
    };
  }
  const sq = Math.sqrt(t);
  const d1 = (Math.log(spot / strike) + (rate + (vol * vol) / 2) * t) / (vol * sq);
  const d2 = d1 - vol * sq;
  const disc = Math.exp(-rate * t);
  const gamma = normPdf(d1) / (spot * vol * sq);
  const vega = (spot * normPdf(d1) * sq) / 100;
  if (kind === "call") {
    const price = spot * normCdf(d1) - strike * disc * normCdf(d2);
    const theta =
      (-(spot * normPdf(d1) * vol) / (2 * sq) - rate * strike * disc * normCdf(d2)) / 365;
    return { price, delta: normCdf(d1), gamma, vega, theta };
  }
  const price = strike * disc * normCdf(-d2) - spot * normCdf(-d1);
  const theta =
    (-(spot * normPdf(d1) * vol) / (2 * sq) + rate * strike * disc * normCdf(-d2)) / 365;
  return { price, delta: normCdf(d1) - 1, gamma, vega, theta };
}

/** Volatility that reproduces `price` (per unit underlying), by bisection. Null when no solution exists. */
export function impliedVol(
  kind: Kind,
  price: number,
  spot: number,
  strike: number,
  t: number,
  rate = 0,
): number | null {
  if (!(price > 0) || !(spot > 0) || !(strike > 0) || !(t > 0)) return null;
  const lowerBound = blackScholes(kind, spot, strike, t, 1e-6, rate).price;
  if (price < lowerBound - 1e-12) return null;
  let lo = 1e-4;
  let hi = 5;
  if (blackScholes(kind, spot, strike, t, hi, rate).price < price) return null;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (blackScholes(kind, spot, strike, t, mid, rate).price > price) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

export const yearsUntil = (expiry: number, now = Date.now() / 1000) =>
  Math.max(0, expiry - now) / (365 * 86400);
