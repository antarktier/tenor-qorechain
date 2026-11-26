import type { Address, Hex, PublicClient } from "viem";
import { minNonce, orderStatus } from "./client";
import { readRecords, type SettlementRecord } from "./records";
import { big, importOrder, orderFromWire, type BookEntry } from "./orders";
import type { Deployment } from "./types";
import snapshots from "./snapshot.json";

export async function history(
  client: PublicClient,
  d: Deployment,
  previous?: { through: bigint; records: SettlementRecord[] },
) {
  const head = await client.getBlockNumber();
  const finalized = head > 12n ? head - 12n : 0n;
  const snapshot = snapshots.find(
    (entry) => entry.contract.toLowerCase() === d.tenor.toLowerCase(),
  );
  const seed =
    previous ??
    (snapshot
      ? {
          through: BigInt(snapshot.through),
          records: snapshot.records.map((r) => ({
            ...r,
            event: r.event as SettlementRecord["event"],
            txHash: r.txHash as Hex,
            args: r.args as Record<string, unknown>,
            blockNumber: BigInt(r.blockNumber),
          })),
        }
      : { through: BigInt(d.deployBlock) - 1n, records: [] });
  const records = [...(await readRecords(client, d, seed.through + 1n, head)), ...seed.records];
  return {
    records,
    checkpoint: {
      through: finalized > seed.through ? finalized : seed.through,
      records: records.filter((r) => r.blockNumber <= finalized || r.blockNumber <= seed.through),
    },
  };
}

export async function orderBook(client: PublicClient, d: Deployment, records: SettlementRecord[]) {
  const entries = new Map<Hex, BookEntry>();
  for (const r of records) {
    if (r.event !== "OrderPosted") continue;
    const { order, orderHash, signature } = r.args;
    entries.set(orderHash as Hex, {
      hash: orderHash as Hex,
      order: orderFromWire(order as Record<string, unknown>),
      signature: signature as Hex,
      filled: 0n,
      cancelled: false,
    });
  }
  const stored = localStorage.getItem(`tenor-orders:${d.tenor}`);
  for (const wire of stored ? (JSON.parse(stored) as string[]) : []) {
    const entry = importOrder(wire, d.tenor, d.chainId);
    entries.set(entry.hash, entry);
  }
  const now = BigInt(Math.floor(Date.now() / 1000));
  return (
    await Promise.all(
      [...entries.values()]
        .filter((e) => big(e.order.deadline) > now)
        .map(async (entry) => {
          const [status, nonce] = await Promise.all([
            orderStatus(client, d.tenor, entry.hash),
            minNonce(client, d.tenor, entry.order.maker as Address),
          ]);
          return {
            ...entry,
            ...status,
            cancelled: status.cancelled || nonce > big(entry.order.nonce),
          };
        }),
    )
  ).filter((e) => !e.cancelled && e.filled < big(e.order.quantity));
}
