import { orderHash, orderMessage, tenorAbi, type Order } from "@tenor/core";
import { getAddress, type Address, type Hex, type PublicClient } from "viem";
import { z } from "zod";
import { client, verifyOnChain } from "./chain";
import type { Config } from "./config";
import type { Store } from "./store";

const MAX_SIGNATURE_BYTES = 4627;
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const bytes32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const uint = z.string().regex(/^\d{1,78}$/);
const orderSchema = z.object({
  maker: address,
  verifyingContract: address,
  chainId: uint,
  seriesId: bytes32,
  isBuy: z.boolean(),
  writeOnFill: z.boolean(),
  quantity: uint,
  premiumPerOption: uint,
  premiumToken: address,
  nonce: uint,
  deadline: uint,
});
const postSchema = z.object({
  order: orderSchema,
  signature: z
    .string()
    .regex(/^0x([0-9a-fA-F]{2})+$/)
    .max(2 + MAX_SIGNATURE_BYTES * 2),
});

interface OrderRow {
  hash: string;
  maker: string;
  series_id: string;
  is_buy: number;
  write_on_fill: number;
  quantity: string;
  premium_per_option: string;
  premium_token: string;
  nonce: string;
  deadline: number;
  verifying_contract: string;
  chain_id: string;
  signature: string;
  created_at: number;
}
interface EventRow {
  block: number;
  log_index: number;
  tx: string;
  ts: number;
  name: string;
  series_id: string | null;
  account: string | null;
  counterparty: string | null;
  quantity: string | null;
  amount_a: string | null;
  amount_b: string | null;
  order_hash: string | null;
  args: string;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const toOrder = (o: z.infer<typeof orderSchema>): Order => ({
  maker: getAddress(o.maker),
  verifyingContract: getAddress(o.verifyingContract),
  chainId: BigInt(o.chainId),
  seriesId: o.seriesId.toLowerCase() as Hex,
  isBuy: o.isBuy,
  writeOnFill: o.writeOnFill,
  quantity: BigInt(o.quantity),
  premiumPerOption: BigInt(o.premiumPerOption),
  premiumToken: getAddress(o.premiumToken),
  nonce: BigInt(o.nonce),
  deadline: BigInt(o.deadline),
});

function rowToOrder(r: OrderRow) {
  return {
    maker: getAddress(r.maker),
    verifyingContract: getAddress(r.verifying_contract),
    chainId: r.chain_id,
    seriesId: r.series_id,
    isBuy: r.is_buy === 1,
    writeOnFill: r.write_on_fill === 1,
    quantity: r.quantity,
    premiumPerOption: r.premium_per_option,
    premiumToken: getAddress(r.premium_token),
    nonce: r.nonce,
    deadline: String(r.deadline),
  };
}

function event(r: EventRow, explorer: string) {
  return {
    name: r.name,
    block: r.block,
    logIndex: r.log_index,
    tx: r.tx,
    txUrl: `${explorer}/tx/${r.tx}`,
    timestamp: r.ts,
    seriesId: r.series_id,
    account: r.account,
    counterparty: r.counterparty,
    quantity: r.quantity,
    amountA: r.amount_a,
    amountB: r.amount_b,
    orderHash: r.order_hash,
    args: JSON.parse(r.args) as Record<string, unknown>,
  };
}

export interface ApiDeps {
  now?: () => number;
  rpc?: PublicClient;
}

export function api(store: Store, cfg: Config, deps: ApiDeps = {}) {
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const rpc = deps.rpc ?? client(cfg);

  async function fillState(hashes: string[]) {
    const filled = new Map<string, bigint>();
    const cancelled = new Set<string>();
    if (hashes.length === 0) return { filled, cancelled };
    const marks = hashes.map(() => "?").join(",");
    const rows = await store.all<{ name: string; order_hash: string; quantity: string | null }>(
      `SELECT name, order_hash, quantity FROM events WHERE order_hash IN (${marks}) AND name IN ('OrderFilled','OrderCancelledEvent')`,
      ...hashes,
    );
    for (const r of rows) {
      if (r.name === "OrderCancelledEvent") cancelled.add(r.order_hash);
      else filled.set(r.order_hash, (filled.get(r.order_hash) ?? 0n) + BigInt(r.quantity ?? "0"));
    }
    return { filled, cancelled };
  }

  async function listOrders(url: URL) {
    const where: string[] = [];
    const params: (string | number)[] = [];
    const seriesId = url.searchParams.get("seriesId");
    const maker = url.searchParams.get("maker");
    const status = url.searchParams.get("status") ?? "open";
    if (!["open", "all"].includes(status)) throw new HttpError(400, "status must be open or all");
    if (seriesId) {
      if (!bytes32.safeParse(seriesId).success)
        throw new HttpError(400, "seriesId must be 32-byte hex");
      where.push("series_id = ?");
      params.push(seriesId.toLowerCase());
    }
    if (maker) {
      if (!address.safeParse(maker).success) throw new HttpError(400, "maker must be an address");
      where.push("maker = ?");
      params.push(maker.toLowerCase());
    }
    if (status === "open") {
      where.push("deadline > ?");
      params.push(now());
    }
    const rows = await store.all<OrderRow>(
      `SELECT * FROM orders ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC LIMIT 500`,
      ...params,
    );
    const { filled, cancelled } = await fillState(rows.map((r) => r.hash));
    return rows
      .map((r) => ({
        hash: r.hash,
        order: rowToOrder(r),
        signature: r.signature,
        filled: (filled.get(r.hash) ?? 0n).toString(),
        cancelled: cancelled.has(r.hash),
        createdAt: r.created_at,
      }))
      .filter(
        (o) => status === "all" || (!o.cancelled && BigInt(o.filled) < BigInt(o.order.quantity)),
      );
  }

  async function postOrder(body: unknown) {
    const parsed = postSchema.safeParse(body);
    if (!parsed.success) throw new HttpError(400, "Order or signature is malformed");
    const order = toOrder(parsed.data.order);
    const signature = parsed.data.signature as Hex;
    if (order.chainId !== BigInt(cfg.chainId))
      throw new HttpError(400, `Order must use chain ID ${cfg.chainId}`);
    if (order.verifyingContract.toLowerCase() !== cfg.tenor)
      throw new HttpError(400, "Order targets a different Tenor contract");
    if (order.deadline <= BigInt(now())) throw new HttpError(400, "Order has already expired");
    if (order.quantity === 0n) throw new HttpError(400, "Quantity must be at least 1");
    if (order.isBuy && order.writeOnFill)
      throw new HttpError(400, "Buy orders cannot write on fill");
    const tenor = cfg.tenor as Address;
    const [state, minNonce, approved] = await Promise.all([
      rpc.readContract({
        address: tenor,
        abi: tenorAbi,
        functionName: "seriesState",
        args: [order.seriesId],
      }),
      rpc.readContract({
        address: tenor,
        abi: tenorAbi,
        functionName: "minNonce",
        args: [order.maker],
      }),
      rpc.readContract({
        address: tenor,
        abi: tenorAbi,
        functionName: "approvedToken",
        args: [order.premiumToken],
      }),
    ]);
    if (!state.exists) throw new HttpError(400, "Series does not exist on chain");
    if (order.nonce < minNonce)
      throw new HttpError(400, "Order nonce is below the maker's minimum nonce");
    if (!approved) throw new HttpError(400, "Premium token is not approved by Tenor");
    const verdict = await verifyOnChain(rpc, order.maker, signature, orderMessage(order));
    if (!verdict.ok) throw new HttpError(400, verdict.reason);
    const hash = orderHash(order);
    await store.batch([
      [
        `INSERT OR IGNORE INTO orders (hash, maker, series_id, is_buy, write_on_fill, quantity, premium_per_option, premium_token, nonce, deadline, verifying_contract, chain_id, signature, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        hash,
        order.maker.toLowerCase(),
        order.seriesId,
        order.isBuy ? 1 : 0,
        order.writeOnFill ? 1 : 0,
        order.quantity.toString(),
        order.premiumPerOption.toString(),
        order.premiumToken.toLowerCase(),
        order.nonce.toString(),
        Number(order.deadline),
        order.verifyingContract.toLowerCase(),
        order.chainId.toString(),
        signature.toLowerCase(),
        now(),
      ],
    ]);
    return { hash };
  }

  async function seriesList() {
    const rows = await store.all<Record<string, string | number>>(
      "SELECT * FROM series ORDER BY expiry, strike_price",
    );
    const stats = await store.all<{ series_id: string; name: string; quantity: string | null }>(
      "SELECT series_id, name, quantity FROM events WHERE name IN ('Written','Exercised','Cancelled','SeriesFinalized','OrderFilled') AND series_id IS NOT NULL",
    );
    const agg = new Map<string, Record<string, bigint>>();
    for (const r of stats) {
      const a = agg.get(r.series_id) ?? {};
      a[r.name] = (a[r.name] ?? 0n) + BigInt(r.quantity ?? "0");
      agg.set(r.series_id, a);
    }
    return rows.map((r) => {
      const a = agg.get(String(r.id)) ?? {};
      const written = a.Written ?? 0n;
      const exercised = a.Exercised ?? 0n;
      const cancelled = a.Cancelled ?? 0n;
      const expired = a.SeriesFinalized ?? 0n;
      return {
        id: r.id,
        underlying: getAddress(String(r.underlying)),
        strikeAsset: getAddress(String(r.strike_asset)),
        strikePrice: r.strike_price,
        contractSize: r.contract_size,
        expiry: r.expiry,
        optionType: r.option_type === 0 ? "call" : "put",
        exerciseStyle: r.exercise_style === 0 ? "american" : "european",
        createdTx: r.created_tx,
        written: written.toString(),
        exercised: exercised.toString(),
        cancelled: cancelled.toString(),
        openInterest: (written - exercised - cancelled - expired).toString(),
        tradedVolume: (a.OrderFilled ?? 0n).toString(),
      };
    });
  }

  async function positions(account: string) {
    if (!address.safeParse(account).success) throw new HttpError(400, "Account must be an address");
    const acct = account.toLowerCase();
    const rows = await store.all<EventRow>(
      "SELECT * FROM events WHERE (account = ? OR counterparty = ?) AND series_id IS NOT NULL ORDER BY block, log_index",
      acct,
      acct,
    );
    const per = new Map<
      string,
      { long: bigint; short: bigint; premiumPaid: bigint; premiumReceived: bigint }
    >();
    const get = (id: string) => {
      let p = per.get(id);
      if (!p) per.set(id, (p = { long: 0n, short: 0n, premiumPaid: 0n, premiumReceived: 0n }));
      return p;
    };
    for (const r of rows) {
      const q = BigInt(r.quantity ?? "0");
      const p = get(r.series_id!);
      if (r.name === "TransferSingle") {
        if (r.counterparty === acct) p.long += q;
        if (r.account === acct) p.long -= q;
      } else if (r.name === "Written" && r.account === acct) p.short += q;
      else if ((r.name === "Cancelled" || r.name === "Reclaimed") && r.account === acct)
        p.short -= q;
      else if (r.name === "OrderFilled") {
        const args = JSON.parse(r.args) as { makerIsBuyer: boolean; premium: string };
        const premium = BigInt(args.premium);
        const makerSide = r.account === acct;
        const pays = makerSide ? args.makerIsBuyer : !args.makerIsBuyer;
        if (pays) p.premiumPaid += premium;
        else p.premiumReceived += premium;
      }
    }
    return [...per.entries()]
      .filter(
        ([, p]) =>
          p.long !== 0n || p.short !== 0n || p.premiumPaid !== 0n || p.premiumReceived !== 0n,
      )
      .map(([seriesId, p]) => ({
        seriesId,
        long: p.long.toString(),
        short: p.short.toString(),
        premiumPaid: p.premiumPaid.toString(),
        premiumReceived: p.premiumReceived.toString(),
      }));
  }

  async function settlements(url: URL) {
    const where = [
      "name IN ('Written','Exercised','Cancelled','Reclaimed','SeriesFinalized','OrderFilled','Deposited','Withdrawn')",
    ];
    const params: (string | number)[] = [];
    const seriesId = url.searchParams.get("seriesId");
    const account = url.searchParams.get("account");
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 100) || 100, 1), 500);
    if (seriesId) {
      if (!bytes32.safeParse(seriesId).success)
        throw new HttpError(400, "seriesId must be 32-byte hex");
      where.push("series_id = ?");
      params.push(seriesId.toLowerCase());
    }
    if (account) {
      if (!address.safeParse(account).success)
        throw new HttpError(400, "account must be an address");
      where.push("(account = ? OR counterparty = ?)");
      params.push(account.toLowerCase(), account.toLowerCase());
    }
    const rows = await store.all<EventRow>(
      `SELECT * FROM events WHERE ${where.join(" AND ")} ORDER BY block DESC, log_index DESC LIMIT ${limit}`,
      ...params,
    );
    return rows.map((r) => event(r, cfg.explorer));
  }

  async function status() {
    const [cursor] = await store.all<{ block: number }>("SELECT block FROM cursor WHERE id = 1");
    const [counts] = await store.all<{ events: number; orders: number; series: number }>(
      "SELECT (SELECT COUNT(*) FROM events) AS events, (SELECT COUNT(*) FROM orders) AS orders, (SELECT COUNT(*) FROM series) AS series",
    );
    return { indexedBlock: cursor?.block ?? null, ...counts };
  }

  const routes = async (request: Request, url: URL): Promise<unknown> => {
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (request.method === "GET" && path === "/health")
      return { ok: true, network: cfg.network, ...(await status()) };
    if (request.method === "GET" && path === "/config")
      return {
        network: cfg.network,
        chainId: cfg.chainId,
        rpc: cfg.rpc,
        tenor: getAddress(cfg.tenor),
        deployBlock: cfg.deployBlock,
        tokens: cfg.tokens,
        explorer: cfg.explorer,
      };
    if (request.method === "GET" && path === "/series") return seriesList();
    const one = path.match(/^\/series\/(0x[0-9a-fA-F]{64})$/);
    if (request.method === "GET" && one) {
      const found = (await seriesList()).find((s) => s.id === one[1].toLowerCase());
      if (!found) throw new HttpError(404, "Series not indexed");
      return found;
    }
    if (request.method === "GET" && path === "/orders") return listOrders(url);
    if (request.method === "POST" && path === "/orders") {
      const text = await request.text();
      if (text.length > 20_000) throw new HttpError(413, "Request body too large");
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        throw new HttpError(400, "Body must be JSON");
      }
      return { status: 201, body: await postOrder(body) };
    }
    const pos = path.match(/^\/positions\/(0x[0-9a-fA-F]{40})$/);
    if (request.method === "GET" && pos) return positions(pos[1]);
    if (request.method === "GET" && path === "/settlements") return settlements(url);
    throw new HttpError(404, "Not found");
  };

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    const loopback = origin !== null && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    const allowed = origin !== null && (cfg.corsOrigins.includes(origin) || loopback);
    const headers: Record<string, string> = {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      vary: "origin",
    };
    if (allowed) {
      headers["access-control-allow-origin"] = origin;
      headers["access-control-allow-methods"] = "GET, POST, OPTIONS";
      headers["access-control-allow-headers"] = "content-type";
    }
    if (request.method === "OPTIONS")
      return new Response(null, { status: allowed ? 204 : 403, headers });
    try {
      const result = await routes(request, url);
      if (
        result &&
        typeof result === "object" &&
        "status" in result &&
        "body" in result &&
        (result as { status: number }).status === 201
      )
        return new Response(JSON.stringify((result as { body: unknown }).body), {
          status: 201,
          headers,
        });
      return new Response(JSON.stringify(result), { status: 200, headers });
    } catch (error) {
      if (error instanceof HttpError)
        return new Response(JSON.stringify({ error: error.message }), {
          status: error.status,
          headers,
        });
      return new Response(JSON.stringify({ error: "Upstream chain request failed" }), {
        status: 502,
        headers,
      });
    }
  };
}
