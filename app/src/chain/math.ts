import { OptionType, type SeriesParams, type SeriesState } from "./types";

/** Bigint mirror of contracts/src/lib/TenorMath.sol plus display conversions. */
export const WAD = 10n ** 18n;

export function mulDiv(a: bigint, b: bigint, d: bigint): bigint {
  if (d === 0n) throw new RangeError("Division by zero");
  return (a * b) / d;
}

export function mulDivUp(a: bigint, b: bigint, d: bigint): bigint {
  if (d === 0n) throw new RangeError("Division by zero");
  const p = a * b;
  return p % d === 0n ? p / d : p / d + 1n;
}

export const underlyingNotional = (quantity: bigint, contractSize: bigint) =>
  quantity * contractSize;
export const strikeDown = (underlyingAmount: bigint, strikePrice: bigint) =>
  mulDiv(underlyingAmount, strikePrice, WAD);
export const strikeUp = (underlyingAmount: bigint, strikePrice: bigint) =>
  mulDivUp(underlyingAmount, strikePrice, WAD);

/** Same as SeriesFactory.collateralFor: calls lock underlying, puts lock strike asset rounded up. */
export function collateralFor(
  p: SeriesParams,
  quantity: bigint,
): { token: "underlying" | "strike"; amount: bigint } {
  const notional = underlyingNotional(quantity, p.contractSize);
  if (p.optionType === OptionType.Call) return { token: "underlying", amount: notional };
  return { token: "strike", amount: strikeUp(notional, p.strikePrice) };
}

/** Same as ExerciseEngine.exercise: what the holder pays and receives for `quantity` options. */
export function exerciseAmounts(p: SeriesParams, quantity: bigint) {
  const notional = underlyingNotional(quantity, p.contractSize);
  if (p.optionType === OptionType.Call) {
    return {
      payToken: "strike" as const,
      paid: strikeUp(notional, p.strikePrice),
      receiveToken: "underlying" as const,
      received: notional,
    };
  }
  return {
    payToken: "underlying" as const,
    paid: notional,
    receiveToken: "strike" as const,
    received: strikeDown(notional, p.strikePrice),
  };
}

/** Same as PositionEngine._releaseShort: pro-rata pool share for `quantity` writer claims, rounded down. */
export function poolShare(s: SeriesState, quantity: bigint) {
  if (s.shortSupply === 0n) return { underlying: 0n, strike: 0n };
  return {
    underlying: mulDiv(s.poolUnderlying, quantity, s.shortSupply),
    strike: mulDiv(s.poolStrike, quantity, s.shortSupply),
  };
}

/** Human strike (strike tokens per one whole underlying token) to the on-chain WAD price. */
export function strikeToWad(
  humanStrike: string,
  underlyingDecimals: number,
  strikeDecimals: number,
): bigint {
  const units = parseUnits(humanStrike, strikeDecimals);
  return mulDiv(units, WAD, 10n ** BigInt(underlyingDecimals));
}

/** On-chain WAD price to strike tokens per one whole underlying token (as a float for display/analytics). */
export function wadToStrike(
  strikePrice: bigint,
  underlyingDecimals: number,
  strikeDecimals: number,
): number {
  const units = mulDiv(strikePrice, 10n ** BigInt(underlyingDecimals), WAD);
  return toNumber(units, strikeDecimals);
}

export function parseUnits(value: string, decimals: number): bigint {
  const text = value.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) throw new Error("Enter a positive number");
  const [whole, frac = ""] = text.split(".");
  if (frac.length > decimals) throw new Error(`Use at most ${decimals} decimal places`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}

export function toNumber(units: bigint, decimals: number): number {
  const base = 10n ** BigInt(decimals);
  return Number(units / base) + Number(units % base) / Number(base);
}

/** Locale-grouped token amount with trailing zeros trimmed. */
export function formatUnits(
  units: bigint,
  decimals: number,
  maxFraction = 4,
  locale = "en-US",
): string {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const fraction = abs % base;
  const digits = Math.min(maxFraction, decimals);
  let frac =
    digits > 0
      ? fraction.toString().padStart(decimals, "0").slice(0, digits).replace(/0+$/, "")
      : "";
  if (!frac && fraction > 0n && whole === 0n) frac = "";
  const grouped = new Intl.NumberFormat(locale).format(whole);
  const tiny = whole === 0n && !frac && fraction > 0n;
  return `${negative ? "−" : ""}${tiny ? `<${(1 / 10 ** digits).toFixed(digits)}` : grouped}${frac ? `.${frac}` : ""}`;
}
