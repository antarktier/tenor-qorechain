import { getAddress, type Hex } from 'viem'
import type { Order } from './types'

export interface BookEntry {
  hash: Hex
  order: Order
  signature: Hex
  filled: bigint
  cancelled: boolean
  createdAt?: number
}

type Wire = Record<string, unknown>

export function orderToWire(order: Order): Wire {
  return Object.fromEntries(Object.entries(order).map(([k, v]) => [k, typeof v === 'bigint' ? v.toString() : v]))
}

export function orderFromWire(raw: Wire): Order {
  const big = (k: string) => BigInt(String(raw[k]))
  return {
    maker: getAddress(String(raw.maker)),
    verifyingContract: getAddress(String(raw.verifyingContract)),
    chainId: big('chainId'),
    seriesId: String(raw.seriesId) as Hex,
    isBuy: raw.isBuy === true || raw.isBuy === 'true',
    writeOnFill: raw.writeOnFill === true || raw.writeOnFill === 'true',
    quantity: big('quantity'),
    premiumPerOption: big('premiumPerOption'),
    premiumToken: getAddress(String(raw.premiumToken)),
    nonce: big('nonce'),
    deadline: big('deadline'),
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, { ...init, headers: { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}) } })
  } catch {
    throw new Error('The order book service is unreachable. Check your connection and try again.')
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string }
  if (!res.ok) throw new Error(body.error ?? `The order book service returned ${res.status}.`)
  return body as T
}

export interface OrderQuery {
  seriesId?: Hex
  maker?: string
  status?: 'open' | 'all'
}

export async function fetchOrders(api: string, query: OrderQuery = {}): Promise<BookEntry[]> {
  const params = new URLSearchParams()
  if (query.seriesId) params.set('seriesId', query.seriesId)
  if (query.maker) params.set('maker', query.maker)
  params.set('status', query.status ?? 'open')
  const body = await call<Wire[] | { orders: Wire[] }>(`${api}/orders?${params}`)
  const rows = Array.isArray(body) ? body : body.orders
  return rows.map((r) => ({
    hash: String(r.hash) as Hex,
    order: orderFromWire(r.order as Wire),
    signature: String(r.signature) as Hex,
    filled: BigInt(String(r.filled ?? '0')),
    cancelled: r.cancelled === true,
    createdAt: r.createdAt === undefined ? undefined : Number(r.createdAt),
  }))
}

export async function postOrder(api: string, order: Order, signature: Hex): Promise<Hex> {
  const body = await call<{ hash: Hex }>(`${api}/orders`, { method: 'POST', body: JSON.stringify({ order: orderToWire(order), signature }) })
  return body.hash
}

export const remaining = (e: BookEntry) => (e.cancelled ? 0n : e.order.quantity - e.filled)
