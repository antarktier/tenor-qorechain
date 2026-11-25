import { concat, encodeAbiParameters, keccak256, toBytes, toHex, type Hex } from 'viem'
import type { Authorization, Order, SeriesParams } from './types'

/** QoreSign message domain for Diana; matches PqcAuth.MESSAGE_PREFIX. */
export const NATIVE_CHAIN_ID = 'qorechain-diana'
export const MESSAGE_PREFIX = `qorechain-msg-v1|${NATIVE_CHAIN_ID}|`
export const AUTH_TAG = 'TENOR_AUTH_V1'
export const ORDER_TAG = 'TENOR_ORDER_V1'
export const SERIES_TAG = 'TENOR_SERIES_V1'

export const seriesParamsComponents = [
  { name: 'underlying', type: 'address' },
  { name: 'strikeAsset', type: 'address' },
  { name: 'strikePrice', type: 'uint256' },
  { name: 'contractSize', type: 'uint256' },
  { name: 'expiry', type: 'uint64' },
  { name: 'optionType', type: 'uint8' },
  { name: 'exerciseStyle', type: 'uint8' },
] as const

export const authorizationComponents = [
  { name: 'op', type: 'uint8' },
  { name: 'account', type: 'address' },
  { name: 'verifyingContract', type: 'address' },
  { name: 'chainId', type: 'uint256' },
  { name: 'seriesId', type: 'bytes32' },
  { name: 'asset', type: 'address' },
  { name: 'quantity', type: 'uint256' },
  { name: 'limit', type: 'uint256' },
  { name: 'recipient', type: 'address' },
  { name: 'flags', type: 'uint256' },
  { name: 'nonce', type: 'uint256' },
  { name: 'deadline', type: 'uint64' },
] as const

export const orderComponents = [
  { name: 'maker', type: 'address' },
  { name: 'verifyingContract', type: 'address' },
  { name: 'chainId', type: 'uint256' },
  { name: 'seriesId', type: 'bytes32' },
  { name: 'isBuy', type: 'bool' },
  { name: 'writeOnFill', type: 'bool' },
  { name: 'quantity', type: 'uint256' },
  { name: 'premiumPerOption', type: 'uint256' },
  { name: 'premiumToken', type: 'address' },
  { name: 'nonce', type: 'uint256' },
  { name: 'deadline', type: 'uint64' },
] as const

/** Bytes handed to the wallet: `abi.encode(TENOR_AUTH_V1, auth)`. QoreSign adds the message prefix. */
export function encodeAuthorization(auth: Authorization): Hex {
  return encodeAbiParameters([{ type: 'string' }, { type: 'tuple', components: authorizationComponents }], [AUTH_TAG, auth])
}

export function encodeOrder(order: Order): Hex {
  return encodeAbiParameters([{ type: 'string' }, { type: 'tuple', components: orderComponents }], [ORDER_TAG, order])
}

/** Exact bytes the ML-DSA-87 key signs and `pqcVerify` checks on chain. */
export function signedMessage(data: Hex): Hex {
  return concat([toHex(toBytes(MESSAGE_PREFIX)), data])
}

export function orderHash(order: Order): Hex {
  return keccak256(signedMessage(encodeOrder(order)))
}

export function authorizationHash(auth: Authorization): Hex {
  return keccak256(signedMessage(encodeAuthorization(auth)))
}

/** Mirrors SeriesFactory.seriesIdOf: equal parameters always give the same id. */
export function seriesIdOf(params: SeriesParams): Hex {
  return keccak256(encodeAbiParameters([{ type: 'string' }, { type: 'tuple', components: seriesParamsComponents }], [SERIES_TAG, params]))
}

/** A fresh single-use nonce. Nonces may be used in any order, so time plus entropy avoids collisions across tabs. */
export function freshNonce(minNonce = 0n, now = Date.now()): bigint {
  const random = BigInt(Math.floor(Math.random() * 1_000_000))
  const candidate = BigInt(now) * 1_000_000n + random
  return candidate < minNonce ? minNonce + random : candidate
}
