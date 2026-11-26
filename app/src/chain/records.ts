import { decodeFunctionData, parseEventLogs, type Hex, type PublicClient } from "viem";
import { tenorAbi } from "./tenor-abi";
import type { Deployment } from "./types";

export const RECORD_EVENTS = [
  "SeriesCreated",
  "Deposited",
  "Withdrawn",
  "Written",
  "Exercised",
  "Cancelled",
  "SeriesFinalized",
  "Reclaimed",
  "OrderFilled",
  "OrderPosted",
  "TokenApproval",
  "OwnershipProposed",
  "OwnershipTransferred",
  "TransferSingle",
  "AuthorizationConsumed",
  "OrderCancelledEvent",
  "MinNonceRaised",
] as const;
export type RecordEvent = (typeof RECORD_EVENTS)[number];

export interface SettlementRecord {
  id: string;
  event: RecordEvent;
  blockNumber: bigint;
  timestamp?: number;
  txHash: Hex;
  args: Record<string, unknown>;
}

const CHUNK = 2_000n;

export async function readRecords(
  client: PublicClient,
  d: Deployment,
  start: bigint,
  head: bigint,
): Promise<SettlementRecord[]> {
  const logs = [];
  for (let from = start < 0n ? 0n : start; from <= head; from += CHUNK) {
    const to = from + CHUNK - 1n > head ? head : from + CHUNK - 1n;
    logs.push(...(await client.getLogs({ address: d.tenor, fromBlock: from, toBlock: to })));
  }
  const parsed = parseEventLogs({ abi: tenorAbi, logs, strict: false }).filter((l) =>
    (RECORD_EVENTS as readonly string[]).includes(l.eventName ?? ""),
  );
  const blocks = [...new Set(parsed.map((l) => l.blockNumber))].slice(-200);
  const times = new Map<bigint, number>();
  await Promise.all(
    blocks.map(async (n) => {
      const block = await client.getBlock({ blockNumber: n });
      times.set(n, Number(block.timestamp));
    }),
  );
  const premiums = new Map<Hex, Hex>();
  await Promise.all(
    parsed
      .filter((log) => log.eventName === "OrderFilled")
      .map(async (log) => {
        if (!log.transactionHash) return;
        try {
          const tx = await client.getTransaction({ hash: log.transactionHash });
          const decoded = decodeFunctionData({ abi: tenorAbi, data: tx.input });
          if (decoded.functionName === "fillOrder")
            premiums.set(log.transactionHash, decoded.args[0].premiumToken);
        } catch {
          // An indirectly submitted fill has no decodable order in the outer transaction.
        }
      }),
  );
  return parsed
    .map((l) => ({
      id: `${l.transactionHash}-${l.logIndex}`,
      event: l.eventName as RecordEvent,
      blockNumber: l.blockNumber,
      timestamp: times.get(l.blockNumber),
      txHash: l.transactionHash,
      args: {
        ...l.args,
        ...(premiums.has(l.transactionHash)
          ? { premiumToken: premiums.get(l.transactionHash) }
          : {}),
      } as Record<string, unknown>,
    }))
    .reverse();
}
