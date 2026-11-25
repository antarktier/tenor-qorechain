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

/** Stringify JSON scalars only; objects become the fallback instead of "[object Object]". */
export const str = (v: unknown, fallback = ''): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' || typeof v === 'boolean' ? String(v) : fallback
export const big = (v: unknown): bigint => BigInt(str(v, '0') || '0')

export function orderToWire(order: Order): Wire {
  return Object.fromEntries(Object.entries(order).map(([k, v]) => [k, typeof v === 'bigint' ? v.toString() : v]))
}

export function orderFromWire(raw: Wire): Order {
  const field = (k: string) => big(raw[k])
  return {
    maker: getAddress(str(raw.maker)),
    verifyingContract: getAddress(str(raw.verifyingContract)),
    chainId: field('chainId'),
    seriesId: str(raw.seriesId) as Hex,
    isBuy: raw.isBuy === true || raw.isBuy === 'true',
    writeOnFill: raw.writeOnFill === true || raw.writeOnFill === 'true',
    quantity: field('quantity'),
    premiumPerOption: field('premiumPerOption'),
    premiumToken: getAddress(str(raw.premiumToken)),
    nonce: field('nonce'),
    deadline: field('deadline'),
  }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, {
      ...init,
      headers: { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}) },
    })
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
    hash: str(r.hash) as Hex,
    order: orderFromWire(r.order as Wire),
    signature: str(r.signature) as Hex,
    filled: big(r.filled),
    cancelled: r.cancelled === true,
    createdAt: r.createdAt === undefined ? undefined : Number(r.createdAt),
  }))
}

export async function postOrder(api: string, order: Order, signature: Hex): Promise<Hex> {
  const body = await call<{ hash: Hex }>(`${api}/orders`, {
    method: 'POST',
    body: JSON.stringify({ order: orderToWire(order), signature }),
  })
  return body.hash
}

export const remaining = (e: BookEntry) => (e.cancelled ? 0n : e.order.quantity - e.filled)

// ----- Indexer reads (service/src/api.ts) -----

export interface SeriesStats {
  id: Hex
  openInterest: bigint
  tradedVolume: bigint
  written: bigint
  exercised: bigint
}

export async function fetchSeriesStats(api: string): Promise<Map<string, SeriesStats>> {
  const rows = await call<Wire[]>(`${api}/series`)
  return new Map(
    rows.map((r) => [
      str(r.id).toLowerCase(),
      {
        id: str(r.id) as Hex,
        openInterest: big(r.openInterest),
        tradedVolume: big(r.tradedVolume),
        written: big(r.written),
        exercised: big(r.exercised),
      },
    ]),
  )
}

export interface PositionCost {
  seriesId: Hex
  premiumPaid: bigint
  premiumReceived: bigint
}

export async function fetchPositionCosts(api: string, account: string): Promise<Map<string, PositionCost>> {
  const rows = await call<Wire[]>(`${api}/positions/${account}`)
  return new Map(
    rows.map((r) => [
      str(r.seriesId).toLowerCase(),
      {
        seriesId: str(r.seriesId) as Hex,
        premiumPaid: big(r.premiumPaid),
        premiumReceived: big(r.premiumReceived),
      },
    ]),
  )
}

export interface Settlement {
  id: string
  name: string
  block: number
  tx: Hex
  txUrl?: string
  timestamp?: number
  seriesId?: Hex
  account?: string
  counterparty?: string
  quantity?: bigint
  amountA?: bigint
  amountB?: bigint
  args: Record<string, unknown>
}

const optBig = (v: unknown) => (v === null || v === undefined || v === '' ? undefined : BigInt(str(v)))

export async function fetchSettlements(
  api: string,
  query: { account?: string; seriesId?: string; limit?: number } = {},
): Promise<Settlement[]> {
  const params = new URLSearchParams()
  if (query.account) params.set('account', query.account)
  if (query.seriesId) params.set('seriesId', query.seriesId)
  params.set('limit', String(query.limit ?? 200))
  const rows = await call<Wire[]>(`${api}/settlements?${params}`)
  return rows.map((r) => ({
    id: `${str(r.tx)}-${str(r.logIndex)}`,
    name: str(r.name),
    block: Number(r.block),
    tx: str(r.tx) as Hex,
    txUrl: r.txUrl ? str(r.txUrl) : undefined,
    timestamp: r.timestamp === null || r.timestamp === undefined ? undefined : Number(r.timestamp),
    seriesId: r.seriesId ? (str(r.seriesId) as Hex) : undefined,
    account: r.account ? str(r.account) : undefined,
    counterparty: r.counterparty ? str(r.counterparty) : undefined,
    quantity: optBig(r.quantity),
    amountA: optBig(r.amountA),
    amountB: optBig(r.amountB),
    args: (r.args ?? {}) as Record<string, unknown>,
  }))
}
