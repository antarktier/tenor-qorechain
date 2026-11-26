import type { Address, Hex } from "viem";

/** Mirrors `Op` in contracts/src/lib/TenorTypes.sol (order matters). */
export const Op = {
  Withdraw: 0,
  Write: 1,
  Exercise: 2,
  Cancel: 3,
  Reclaim: 4,
  Transfer: 5,
  CancelOrder: 6,
  Fill: 7,
  BumpNonce: 8,
  ApproveToken: 9,
  ProposeOwner: 10,
  AcceptOwner: 11,
} as const;
export type Op = (typeof Op)[keyof typeof Op];

export const OptionType = { Call: 0, Put: 1 } as const;
export type OptionType = (typeof OptionType)[keyof typeof OptionType];
export const ExerciseStyle = { American: 0, European: 1 } as const;
export type ExerciseStyle = (typeof ExerciseStyle)[keyof typeof ExerciseStyle];

export interface SeriesParams {
  underlying: Address;
  strikeAsset: Address;
  /** Strike asset base units per 1e18 underlying base units (WAD). */
  strikePrice: bigint;
  /** Underlying base units per option. */
  contractSize: bigint;
  expiry: bigint;
  optionType: OptionType;
  exerciseStyle: ExerciseStyle;
}

export interface SeriesState {
  exists: boolean;
  longSupply: bigint;
  shortSupply: bigint;
  poolUnderlying: bigint;
  poolStrike: bigint;
  totalWritten: bigint;
  totalExercised: bigint;
  totalCancelled: bigint;
  finalized: boolean;
}

export interface Series {
  id: Hex;
  params: SeriesParams;
  state: SeriesState;
}

export interface Authorization {
  op: Op;
  account: Address;
  verifyingContract: Address;
  chainId: bigint;
  seriesId: Hex;
  asset: Address;
  quantity: bigint;
  limit: bigint;
  recipient: Address;
  flags: bigint;
  nonce: bigint;
  deadline: bigint;
}

export interface Order {
  maker: Address;
  verifyingContract: Address;
  chainId: bigint;
  seriesId: Hex;
  isBuy: boolean;
  writeOnFill: boolean;
  quantity: bigint;
  premiumPerOption: bigint;
  premiumToken: Address;
  nonce: bigint;
  deadline: bigint;
}

export interface Token {
  address: Address;
  symbol: string;
  decimals: number;
}

export interface Deployment {
  network: "diana" | "local";
  chainId: number;
  rpc: string;
  tenor: Address;
  deployBlock: number;
  tokens: Token[];
  version?: number;
  explorer?: string;
}

export const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";
export const ZERO_BYTES32: Hex =
  "0x0000000000000000000000000000000000000000000000000000000000000000";
export const FLAG_TAKER_WRITES = 1n;
export const EUROPEAN_WINDOW = 3600n;
export const MAX_TENOR = 730n * 86400n;
