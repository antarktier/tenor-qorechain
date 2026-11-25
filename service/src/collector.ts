import { tenorAbi } from "@tenor/core";
import { decodeEventLog, type Hex, type Log } from "viem";
import { client } from "./chain";
import type { Config } from "./config";
import type { Statement, Store } from "./store";

const json = (value: unknown) =>
  JSON.stringify(value, (_, v) => (typeof v === "bigint" ? v.toString() : v));
const s = (v: unknown): string | null =>
  typeof v === "string" || typeof v === "bigint" || typeof v === "number" || typeof v === "boolean"
    ? String(v).toLowerCase()
    : null;

type Row = [
  string | null,
  string | null,
  string | null,
  string | null,
  string | null,
  string | null,
  string | null,
];

/** Maps an event to (series_id, account, counterparty, quantity, amount_a, amount_b, order_hash). */
export function project(name: string, a: Record<string, unknown>): Row {
  switch (name) {
    case "SeriesCreated":
      return [s(a.seriesId), null, null, null, null, null, null];
    case "Deposited":
      return [null, s(a.account), s(a.token), null, s(a.amount), null, null];
    case "Withdrawn":
      return [null, s(a.account), s(a.recipient), null, s(a.amount), s(a.token), null];
    case "Written":
      return [s(a.seriesId), s(a.writer), s(a.holder), s(a.quantity), s(a.collateral), null, null];
    case "Exercised":
      return [
        s(a.seriesId),
        s(a.holder),
        s(a.recipient),
        s(a.quantity),
        s(a.paid),
        s(a.received),
        null,
      ];
    case "Cancelled":
      return [
        s(a.seriesId),
        s(a.writer),
        null,
        s(a.quantity),
        s(a.underlyingOut),
        s(a.strikeOut),
        null,
      ];
    case "Reclaimed":
      return [
        s(a.seriesId),
        s(a.writer),
        null,
        s(a.quantity),
        s(a.underlyingOut),
        s(a.strikeOut),
        null,
      ];
    case "SeriesFinalized":
      return [s(a.seriesId), null, null, s(a.expiredLongs), null, null, null];
    case "OrderFilled":
      return [
        s(a.seriesId),
        s(a.maker),
        s(a.taker),
        s(a.quantity),
        s(a.premium),
        null,
        s(a.orderHash),
      ];
    case "OrderCancelledEvent":
      return [null, s(a.maker), null, null, null, null, s(a.orderHash)];
    case "TransferSingle":
      return [
        "0x" +
          BigInt(a.id as bigint)
            .toString(16)
            .padStart(64, "0"),
        s(a.from),
        s(a.to),
        s(a.value),
        null,
        null,
        null,
      ];
    case "AuthorizationConsumed":
      return [null, s(a.account), null, null, s(a.nonce), s(a.op), s(a.authHash)];
    default:
      return [null, null, null, null, null, null, null];
  }
}

export async function collect(store: Store, cfg: Config) {
  const rpc = client(cfg);
  const [row] = await store.all<{ block: number }>("SELECT block FROM cursor WHERE id = 1");
  const from = BigInt(row ? row.block + 1 : cfg.deployBlock);
  const head = await rpc.getBlockNumber();
  if (from > head) return { from: Number(from), to: Number(head), events: 0 };
  const to =
    from + BigInt(cfg.blocksPerTick) - 1n < head ? from + BigInt(cfg.blocksPerTick) - 1n : head;
  const logs = (await rpc.getLogs({ address: cfg.tenor, fromBlock: from, toBlock: to })) as Log[];
  const times = new Map<bigint, number>();
  for (const block of new Set(logs.map((l) => l.blockNumber!))) {
    times.set(block, Number((await rpc.getBlock({ blockNumber: block })).timestamp));
  }
  const statements: Statement[] = [];
  for (const log of logs) {
    let decoded;
    try {
      decoded = decodeEventLog({
        abi: tenorAbi,
        data: log.data,
        topics: log.topics as [Hex, ...Hex[]],
      });
    } catch {
      continue;
    }
    const args = (decoded.args ?? {}) as Record<string, unknown>;
    const name = decoded.eventName as string;
    statements.push([
      `INSERT OR IGNORE INTO events (block, log_index, tx, ts, name, series_id, account, counterparty, quantity, amount_a, amount_b, order_hash, args)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      Number(log.blockNumber),
      Number(log.logIndex),
      log.transactionHash!,
      times.get(log.blockNumber!) ?? 0,
      name,
      ...project(name, args),
      json(args),
    ]);
    if (name === "SeriesCreated") {
      statements.push([
        `INSERT OR IGNORE INTO series (id, underlying, strike_asset, strike_price, contract_size, expiry, option_type, exercise_style, created_block, created_tx)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        s(args.seriesId),
        s(args.underlying),
        s(args.strikeAsset),
        String(args.strikePrice),
        String(args.contractSize),
        Number(args.expiry),
        Number(args.optionType),
        Number(args.exerciseStyle),
        Number(log.blockNumber),
        log.transactionHash!,
      ]);
    }
  }
  statements.push([
    "INSERT INTO cursor (id, block) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET block = excluded.block",
    Number(to),
  ]);
  await store.batch(statements);
  return { from: Number(from), to: Number(to), events: logs.length };
}

/** Catch up to head (used by the local runner and tests). */
export async function collectAll(store: Store, cfg: Config, maxRounds = 50) {
  let total = 0;
  for (let i = 0; i < maxRounds; i++) {
    const r = await collect(store, cfg);
    total += r.events;
    if (r.from > r.to || r.to >= Number(await client(cfg).getBlockNumber())) break;
  }
  return total;
}
