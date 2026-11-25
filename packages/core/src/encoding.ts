import { concat, encodeAbiParameters, keccak256, stringToHex, toBytes, type Hex } from "viem";
import {
  AUTH_TAG,
  MESSAGE_PREFIX,
  ORDER_TAG,
  SERIES_TAG,
  type Authorization,
  type Order,
  type SeriesParams,
} from "./types";

export const seriesComponents = [
  { name: "underlying", type: "address" },
  { name: "strikeAsset", type: "address" },
  { name: "strikePrice", type: "uint256" },
  { name: "contractSize", type: "uint256" },
  { name: "expiry", type: "uint64" },
  { name: "optionType", type: "uint8" },
  { name: "exerciseStyle", type: "uint8" },
] as const;

export const authComponents = [
  { name: "op", type: "uint8" },
  { name: "account", type: "address" },
  { name: "verifyingContract", type: "address" },
  { name: "chainId", type: "uint256" },
  { name: "seriesId", type: "bytes32" },
  { name: "asset", type: "address" },
  { name: "quantity", type: "uint256" },
  { name: "limit", type: "uint256" },
  { name: "recipient", type: "address" },
  { name: "flags", type: "uint256" },
  { name: "nonce", type: "uint256" },
  { name: "deadline", type: "uint64" },
] as const;

export const orderComponents = [
  { name: "maker", type: "address" },
  { name: "verifyingContract", type: "address" },
  { name: "chainId", type: "uint256" },
  { name: "seriesId", type: "bytes32" },
  { name: "isBuy", type: "bool" },
  { name: "writeOnFill", type: "bool" },
  { name: "quantity", type: "uint256" },
  { name: "premiumPerOption", type: "uint256" },
  { name: "premiumToken", type: "address" },
  { name: "nonce", type: "uint256" },
  { name: "deadline", type: "uint64" },
] as const;

/** abi.encode("TENOR_SERIES_V1", params) hashed: the deterministic series id. */
export function seriesId(params: SeriesParams): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "string" }, { type: "tuple", components: seriesComponents }],
      [SERIES_TAG, { ...params }],
    ),
  );
}

/** Payload signed for an authorization, without the QoreChain message prefix. */
export function encodeAuthorization(auth: Authorization): Hex {
  return encodeAbiParameters(
    [{ type: "string" }, { type: "tuple", components: authComponents }],
    [AUTH_TAG, { ...auth }],
  );
}

export function encodeOrder(order: Order): Hex {
  return encodeAbiParameters(
    [{ type: "string" }, { type: "tuple", components: orderComponents }],
    [ORDER_TAG, { ...order }],
  );
}

/** Full message verified on chain by pqcVerify: prefix ++ payload. */
export function authorizationMessage(auth: Authorization): Hex {
  return concat([stringToHex(MESSAGE_PREFIX), encodeAuthorization(auth)]);
}

export function orderMessage(order: Order): Hex {
  return concat([stringToHex(MESSAGE_PREFIX), encodeOrder(order)]);
}

export function orderHash(order: Order): Hex {
  return keccak256(orderMessage(order));
}

export function authorizationHash(auth: Authorization): Hex {
  return keccak256(authorizationMessage(auth));
}

export const payloadBytes = (hex: Hex) => toBytes(hex);
