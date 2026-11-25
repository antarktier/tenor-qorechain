import { OptionType } from "./types";

/**
 * Analytical option valuation (Black–Scholes–Merton). Display-only: these numbers never feed
 * on-chain settlement, which is purely physical and oracle-free.
 */
export interface PricingInput {
  optionType: OptionType;
  spot: number;
  strike: number;
  /** Years to expiry. */
  t: number;
  /** Annualised volatility, e.g. 0.6. */
  vol: number;
  /** Continuously compounded risk-free rate. */
  rate?: number;
}

const SQRT2PI = Math.sqrt(2 * Math.PI);
export const normPdf = (x: number) => Math.exp(-0.5 * x * x) / SQRT2PI;

/** Standard normal CDF (Abramowitz–Stegun 7.1.26 via erf, |error| < 7.5e-8). */
export function normCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-z * z);
  return 0.5 * (1 + sign * y);
}

function d1d2({ spot, strike, t, vol, rate = 0 }: PricingInput) {
  const sq = vol * Math.sqrt(t);
  const d1 = (Math.log(spot / strike) + (rate + 0.5 * vol * vol) * t) / sq;
  return { d1, d2: d1 - sq };
}

export function price(input: PricingInput): number {
  const { optionType, spot, strike, t, rate = 0 } = input;
  if (t <= 0 || input.vol <= 0) {
    return optionType === OptionType.Call ? Math.max(spot - strike, 0) : Math.max(strike - spot, 0);
  }
  const { d1, d2 } = d1d2(input);
  const df = Math.exp(-rate * t);
  return optionType === OptionType.Call
    ? spot * normCdf(d1) - strike * df * normCdf(d2)
    : strike * df * normCdf(-d2) - spot * normCdf(-d1);
}

export interface Greeks {
  delta: number;
  gamma: number;
  /** Per calendar day. */
  theta: number;
  /** Per 1 volatility point (0.01). */
  vega: number;
  /** Per 1% rate change. */
  rho: number;
}

export function greeks(input: PricingInput): Greeks {
  const { optionType, spot, strike, t, vol, rate = 0 } = input;
  if (t <= 0 || vol <= 0) {
    const itm = optionType === OptionType.Call ? spot > strike : spot < strike;
    return {
      delta: itm ? (optionType === OptionType.Call ? 1 : -1) : 0,
      gamma: 0,
      theta: 0,
      vega: 0,
      rho: 0,
    };
  }
  const { d1, d2 } = d1d2(input);
  const df = Math.exp(-rate * t);
  const pdf = normPdf(d1);
  const gamma = pdf / (spot * vol * Math.sqrt(t));
  const vega = (spot * pdf * Math.sqrt(t)) / 100;
  if (optionType === OptionType.Call) {
    return {
      delta: normCdf(d1),
      gamma,
      theta: (-(spot * pdf * vol) / (2 * Math.sqrt(t)) - rate * strike * df * normCdf(d2)) / 365,
      vega,
      rho: (strike * t * df * normCdf(d2)) / 100,
    };
  }
  return {
    delta: normCdf(d1) - 1,
    gamma,
    theta: (-(spot * pdf * vol) / (2 * Math.sqrt(t)) + rate * strike * df * normCdf(-d2)) / 365,
    vega,
    rho: (-strike * t * df * normCdf(-d2)) / 100,
  };
}

/** Implied volatility by bisection on [1e-4, 5]. Returns undefined when the premium is outside no-arbitrage bounds. */
export function impliedVol(input: Omit<PricingInput, "vol">, premium: number): number | undefined {
  const lo = price({ ...input, vol: 1e-4 });
  const hi = price({ ...input, vol: 5 });
  if (!(premium >= lo && premium <= hi)) return undefined;
  let a = 1e-4;
  let b = 5;
  for (let i = 0; i < 100; i++) {
    const m = (a + b) / 2;
    if (price({ ...input, vol: m }) < premium) a = m;
    else b = m;
    if (b - a < 1e-7) break;
  }
  return (a + b) / 2;
}
