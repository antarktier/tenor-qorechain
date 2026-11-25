import { parseEventLogs, type Hex, type PublicClient } from 'viem'
import { tenorAbi } from './tenor-abi'
import type { Deployment } from './types'

export const RECORD_EVENTS = [
  'SeriesCreated',
  'Deposited',
  'Withdrawn',
  'Written',
  'Exercised',
  'Cancelled',
  'SeriesFinalized',
  'Reclaimed',
  'OrderFilled',
  'OrderCancelledEvent',
  'MinNonceRaised',
] as const
export type RecordEvent = (typeof RECORD_EVENTS)[number]

export interface SettlementRecord {
  id: string
  event: RecordEvent
  blockNumber: bigint
  timestamp?: number
  txHash: Hex
  args: Record<string, unknown>
}

const CHUNK = 20_000n

/** Reads Tenor's own events from the deployment block. Every row links to its transaction. */
export async function readRecords(client: PublicClient, d: Deployment, maxBlocks = 400_000n): Promise<SettlementRecord[]> {
  const head = await client.getBlockNumber()
  const start = BigInt(d.deployBlock) > head - maxBlocks ? BigInt(d.deployBlock) : head - maxBlocks
  const logs = []
  for (let from = start < 0n ? 0n : start; from <= head; from += CHUNK) {
    const to = from + CHUNK - 1n > head ? head : from + CHUNK - 1n
    logs.push(...(await client.getLogs({ address: d.tenor, fromBlock: from, toBlock: to })))
  }
  const parsed = parseEventLogs({ abi: tenorAbi, logs, strict: false }).filter((l) =>
    (RECORD_EVENTS as readonly string[]).includes(l.eventName ?? ''),
  )
  const blocks = [...new Set(parsed.map((l) => l.blockNumber))].slice(-200)
  const times = new Map<bigint, number>()
  await Promise.all(
    blocks.map(async (n) => {
      const block = await client.getBlock({ blockNumber: n })
      times.set(n, Number(block.timestamp))
    }),
  )
  return parsed
    .map((l) => ({
      id: `${l.transactionHash}-${l.logIndex}`,
      event: l.eventName as RecordEvent,
      blockNumber: l.blockNumber,
      timestamp: times.get(l.blockNumber),
      txHash: l.transactionHash,
      args: (l.args ?? {}) as Record<string, unknown>,
    }))
    .reverse()
}
