import { formatUnits, toNumber, wadToStrike } from "../chain/math";
import { OptionType, ExerciseStyle, type Series, type Token } from "../chain/types";

export type TokenOf = (address: `0x${string}`) => Token;

const num = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
export const fmtNumber = (v: number, digits = 4) =>
  Number.isFinite(v)
    ? new Intl.NumberFormat("en-US", { maximumFractionDigits: digits }).format(v)
    : v > 0
      ? "Unlimited"
      : "Unlimited loss";
export const fmtSigned = (v: number, digits = 2) =>
  Number.isFinite(v)
    ? `${v > 0 ? "+" : v < 0 ? "−" : ""}${new Intl.NumberFormat("en-US", { maximumFractionDigits: digits }).format(Math.abs(v))}`
    : v > 0
      ? "Unlimited"
      : "Unlimited";

export const fmtAmount = (units: bigint, token: Token) =>
  `${formatUnits(units, token.decimals)} ${token.symbol}`;

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});
const dayFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
export const fmtExpiry = (unix: bigint | number) => `${dateFmt.format(Number(unix) * 1000)} UTC`;
export const fmtDay = (unix: bigint | number) => dayFmt.format(Number(unix) * 1000);

export function strikeOf(s: Series, token: TokenOf): number {
  return wadToStrike(
    s.params.strikePrice,
    token(s.params.underlying).decimals,
    token(s.params.strikeAsset).decimals,
  );
}

/** Whole underlying tokens per option. */
export const sizeOf = (s: Series, token: TokenOf) =>
  toNumber(s.params.contractSize, token(s.params.underlying).decimals);

export const kindOf = (s: Series) =>
  (s.params.optionType === OptionType.Call ? "call" : "put") as "call" | "put";
export const kindLabel = (s: Series) => (s.params.optionType === OptionType.Call ? "Call" : "Put");
export const styleLabel = (s: Series) =>
  s.params.exerciseStyle === ExerciseStyle.American ? "American" : "European";

export function seriesName(s: Series, token: TokenOf): string {
  const u = token(s.params.underlying);
  const k = token(s.params.strikeAsset);
  return `${u.symbol} ${num.format(strikeOf(s, token))} ${k.symbol} ${kindLabel(s)}`;
}

export const pairKey = (s: Series) =>
  `${s.params.underlying.toLowerCase()}/${s.params.strikeAsset.toLowerCase()}`;

export type Phase = "live" | "exercise-window" | "expired" | "finalized";

export function phaseOf(s: Series, now = Math.floor(Date.now() / 1000)): Phase {
  if (s.state.finalized) return "finalized";
  if (now >= Number(s.params.expiry)) return "expired";
  if (s.params.exerciseStyle === ExerciseStyle.European && now + 3600 >= Number(s.params.expiry))
    return "exercise-window";
  return "live";
}

export function canExercise(s: Series, now = Math.floor(Date.now() / 1000)): boolean {
  const p = phaseOf(s, now);
  return s.params.exerciseStyle === ExerciseStyle.American ? p === "live" : p === "exercise-window";
}

export const shortHex = (v: string, head = 6, tail = 4) =>
  v.length <= head + tail + 1 ? v : `${v.slice(0, head)}…${v.slice(-tail)}`;
