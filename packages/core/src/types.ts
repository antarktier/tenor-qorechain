import type { Address, Hex } from "viem";

export const NATIVE_CHAIN_ID = "qorechain-diana";
export const EVM_CHAIN_ID = 9800n;
export const MESSAGE_PREFIX = "qorechain-msg-v1|qorechain-diana|";
export const AUTH_TAG = "TENOR_AUTH_V1";
export const ORDER_TAG = "TENOR_ORDER_V1";
export const SERIES_TAG = "TENOR_SERIES_V1";
export const PQC_VERIFY = "0x0000000000000000000000000000000000000a01" as const;
export const PQC_KEY_STATUS = "0x0000000000000000000000000000000000000a02" as const;

export enum OptionType {
  Call = 0,
  Put = 1,
}

export enum ExerciseStyle {
  American = 0,
  European = 1,
}

export enum Op {
  Withdraw = 0,
  Write = 1,
  Exercise = 2,
  Cancel = 3,
  Reclaim = 4,
  Transfer = 5,
  CancelOrder = 6,
  Fill = 7,
  BumpNonce = 8,
  ApproveToken = 9,
  ProposeOwner = 10,
  AcceptOwner = 11,
}

export const FLAG_TAKER_WRITES = 1n;

export interface SeriesParams {
  underlying: Address;
  strikeAsset: Address;
  /** Strike-asset base units per 1e18 underlying base units (WAD). */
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
