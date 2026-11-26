import { concat, toBytes, toHex, type Hex } from "viem";

/** QoreSign message domain for Diana; matches PqcAuth.MESSAGE_PREFIX. */
export const NATIVE_CHAIN_ID = "qorechain-diana";
export const MESSAGE_PREFIX = `qorechain-msg-v1|${NATIVE_CHAIN_ID}|`;

export {
  encodeAuthorization,
  encodeOrder,
  orderHash,
  authorizationHash,
  seriesId as seriesIdOf,
} from "@tenor/core";

/** Exact bytes the ML-DSA-87 key signs and `pqcVerify` checks on chain. */
export function signedMessage(data: Hex): Hex {
  return concat([toHex(toBytes(MESSAGE_PREFIX)), data]);
}

/** A fresh single-use nonce. Nonces may be used in any order, so time plus entropy avoids collisions across tabs. */
export function freshNonce(minNonce = 0n, now = Date.now()): bigint {
  const random = BigInt(Math.floor(Math.random() * 1_000_000));
  const candidate = BigInt(now) * 1_000_000n + random;
  return candidate < minNonce ? minNonce + random : candidate;
}
