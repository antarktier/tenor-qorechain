import { getAddress, isHex, size, type Address, type Hex } from "viem";
import { orderHash } from "./encode";
import type { Order } from "./types";

export interface BookEntry {
  hash: Hex;
  order: Order;
  signature: Hex;
  filled: bigint;
  cancelled: boolean;
  createdAt?: number;
}

type Wire = Record<string, unknown>;

/** Stringify JSON scalars only; objects become the fallback instead of "[object Object]". */
export const str = (v: unknown, fallback = ""): string =>
  typeof v === "string"
    ? v
    : typeof v === "number" || typeof v === "bigint" || typeof v === "boolean"
      ? String(v)
      : fallback;
export const big = (v: unknown): bigint => BigInt(str(v, "0") || "0");

export function orderToWire(order: Order): Wire {
  return Object.fromEntries(
    Object.entries(order).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v]),
  );
}

export function orderFromWire(raw: Wire): Order {
  const field = (k: string) => big(raw[k]);
  return {
    maker: getAddress(str(raw.maker)),
    verifyingContract: getAddress(str(raw.verifyingContract)),
    chainId: field("chainId"),
    seriesId: str(raw.seriesId) as Hex,
    isBuy: raw.isBuy === true || raw.isBuy === "true",
    writeOnFill: raw.writeOnFill === true || raw.writeOnFill === "true",
    quantity: field("quantity"),
    premiumPerOption: field("premiumPerOption"),
    premiumToken: getAddress(str(raw.premiumToken)),
    nonce: field("nonce"),
    deadline: field("deadline"),
  };
}

export function importOrder(wire: string, contract: Address, chainId: number): BookEntry {
  if (wire.length > 20_000) throw new Error("Signed order is too large.");
  const { order: raw, signature } = JSON.parse(wire);
  const order = orderFromWire(raw);
  if (order.verifyingContract !== contract || order.chainId !== BigInt(chainId))
    throw new Error("Order belongs to another deployment.");
  if (!isHex(signature) || size(signature) !== 4627 || order.quantity <= 0n)
    throw new Error("Invalid signed order.");
  return { hash: orderHash(order), order, signature, filled: 0n, cancelled: false };
}

export function storeOrder(wire: string, contract: Address, chainId: number) {
  const { hash } = importOrder(wire, contract, chainId);
  const key = `tenor-orders:${contract}`;
  const orders = JSON.parse(localStorage.getItem(key) ?? "[]") as string[];
  if (!orders.some((value) => importOrder(value, contract, chainId).hash === hash))
    localStorage.setItem(key, JSON.stringify([...orders, wire]));
}

export const remaining = (e: BookEntry) => (e.cancelled ? 0n : e.order.quantity - e.filled);

export interface SeriesStats {
  id: Hex;
  openInterest: bigint;
  tradedVolume: bigint;
  written: bigint;
  exercised: bigint;
}

export interface Settlement {
  id: string;
  name: string;
  block: number;
  tx: Hex;
  txUrl?: string;
  timestamp?: number;
  seriesId?: Hex;
  account?: string;
  counterparty?: string;
  quantity?: bigint;
  amountA?: bigint;
  amountB?: bigint;
  args: Record<string, unknown>;
}
