import { messagePqSignBytes, pqSign, pqVerify } from "@qorechain/qoresign";
import { bytesToHex, hexToBytes, type Hex } from "viem";
import { encodeAuthorization, encodeOrder } from "./encoding";
import { EVM_CHAIN_ID, NATIVE_CHAIN_ID, type Authorization, type Order } from "./types";

/** Bytes pqcVerify checks on chain: "qorechain-msg-v1|qorechain-diana|" ++ payload. */
export const pqMessage = (payload: Hex) => messagePqSignBytes(NATIVE_CHAIN_ID, hexToBytes(payload));

/** Raw ML-DSA-87 signature (4627 bytes) over the prefixed payload, ready for the contract. */
export function signPayload(payload: Hex, secretKey: Uint8Array): Hex {
  return bytesToHex(pqSign(secretKey, pqMessage(payload)));
}

export function signAuthorization(auth: Authorization, secretKey: Uint8Array): Hex {
  if (auth.chainId !== EVM_CHAIN_ID) throw new Error("Expected Diana EVM chain ID 9800");
  return signPayload(encodeAuthorization(auth), secretKey);
}

export function signOrder(order: Order, secretKey: Uint8Array): Hex {
  if (order.chainId !== EVM_CHAIN_ID) throw new Error("Expected Diana EVM chain ID 9800");
  return signPayload(encodeOrder(order), secretKey);
}

/** Local ML-DSA-87 verification against a registered public key (never throws). */
export function verifyPayload(payload: Hex, signature: Hex, publicKey: Uint8Array): boolean {
  return pqVerify(publicKey, pqMessage(payload), hexToBytes(signature));
}
