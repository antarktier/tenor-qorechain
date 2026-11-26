import { erc20Abi, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { minNonce } from "./client";
import { encodeAuthorization, encodeOrder, freshNonce, orderHash } from "./encode";
import { tenorAbi } from "./tenor-abi";
import {
  FLAG_TAKER_WRITES,
  ZERO_ADDRESS,
  ZERO_BYTES32,
  type Authorization,
  type Deployment,
  type Op,
  type Order,
  type SeriesParams,
} from "./types";
import type { Session } from "./wallet";
import type { BookEntry } from "./orders";

export const AUTH_TTL_SECONDS = 15 * 60;

export interface Ctx {
  d: Deployment;
  client: PublicClient;
  session: Session;
}

type AuthFields = Partial<
  Omit<Authorization, "op" | "account" | "verifyingContract" | "chainId" | "nonce" | "deadline">
>;

export async function buildAuth(
  ctx: Ctx,
  op: Op,
  fields: AuthFields,
  now = Math.floor(Date.now() / 1000),
): Promise<Authorization> {
  const floor = await minNonce(ctx.client, ctx.d.tenor, ctx.session.address);
  return {
    op,
    account: ctx.session.address,
    verifyingContract: ctx.d.tenor,
    chainId: BigInt(ctx.d.chainId),
    seriesId: fields.seriesId ?? ZERO_BYTES32,
    asset: fields.asset ?? ZERO_ADDRESS,
    quantity: fields.quantity ?? 0n,
    limit: fields.limit ?? 0n,
    recipient: fields.recipient ?? ZERO_ADDRESS,
    flags: fields.flags ?? 0n,
    nonce: freshNonce(floor),
    deadline: BigInt(now + AUTH_TTL_SECONDS),
  };
}

async function send(
  ctx: Ctx,
  functionName: string,
  args: readonly unknown[],
  address: Address = ctx.d.tenor,
  abi: unknown = tenorAbi,
): Promise<Hex> {
  const wallet = await ctx.session.wallet();
  const request = {
    address,
    abi,
    functionName,
    args,
    account: wallet.account ?? ctx.session.address,
    chain: wallet.chain,
  };
  // Simulate first so contract errors surface with their decoded names before the wallet prompt.
  await ctx.client.simulateContract(request as never);
  const hash = await wallet.writeContract(request as never);
  const receipt = await ctx.client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`Transaction ${hash} reverted.`);
  return hash;
}

/** Sign an authorization with the account's ML-DSA-87 key and submit the matching entry point. */
export async function authorized(
  ctx: Ctx,
  functionName:
    | "withdraw"
    | "write"
    | "exercise"
    | "cancel"
    | "reclaim"
    | "transferPosition"
    | "raiseMinNonce",
  op: Op,
  fields: AuthFields,
) {
  const auth = await buildAuth(ctx, op, fields);
  const signature = await ctx.session.signPq(encodeAuthorization(auth));
  return send(ctx, functionName, [auth, signature]);
}

export async function deposit(ctx: Ctx, token: Address, amount: bigint, allowance: bigint) {
  if (allowance < amount) await send(ctx, "approve", [ctx.d.tenor, amount], token, erc20Abi);
  return send(ctx, "deposit", [token, amount, ctx.session.address]);
}

export const createSeries = (ctx: Ctx, params: SeriesParams) => send(ctx, "createSeries", [params]);
export const finalizeSeries = (ctx: Ctx, seriesId: Hex) => send(ctx, "finalize", [seriesId]);

export async function signOrder(
  ctx: Ctx,
  fields: Pick<
    Order,
    "seriesId" | "isBuy" | "writeOnFill" | "quantity" | "premiumPerOption" | "premiumToken"
  >,
  ttlSeconds: number,
) {
  const floor = await minNonce(ctx.client, ctx.d.tenor, ctx.session.address);
  const order: Order = {
    ...fields,
    maker: ctx.session.address,
    verifyingContract: ctx.d.tenor,
    chainId: BigInt(ctx.d.chainId),
    nonce: freshNonce(floor),
    deadline: BigInt(Math.floor(Date.now() / 1000) + ttlSeconds),
  };
  const signature = await ctx.session.signPq(encodeOrder(order));
  return { order, signature, hash: orderHash(order) };
}

/** Taker side of an atomic fill. `takerWrites` lets a seller of longs mint them against new collateral. */
export async function fillOrder(
  ctx: Ctx,
  entry: BookEntry,
  quantity: bigint,
  takerWrites: boolean,
) {
  const auth = await buildAuth(ctx, 7, {
    seriesId: entry.order.seriesId,
    asset: entry.order.premiumToken,
    quantity,
    limit: BigInt(orderHash(entry.order)),
    recipient: ctx.session.address,
    flags: entry.order.isBuy && takerWrites ? FLAG_TAKER_WRITES : 0n,
  });
  const signature = await ctx.session.signPq(encodeAuthorization(auth));
  return send(ctx, "fillOrder", [entry.order, entry.signature, auth, signature]);
}

export async function cancelOrder(ctx: Ctx, entry: BookEntry) {
  const auth = await buildAuth(ctx, 6, {
    seriesId: entry.order.seriesId,
    limit: BigInt(orderHash(entry.order)),
  });
  const signature = await ctx.session.signPq(encodeAuthorization(auth));
  return send(ctx, "cancelOrder", [entry.order, auth, signature]);
}

export const demoTokenAbi = parseAbi([
  "function faucet()",
  "function faucetAmount() view returns (uint256)",
  "function lastFaucet(address) view returns (uint256)",
  "function FAUCET_COOLDOWN() view returns (uint256)",
]);

/** Faucet details for Tenor's demo tokens; undefined for tokens without a faucet. */
export async function faucetInfo(client: PublicClient, token: Address, account: Address) {
  try {
    const [amount, last, cooldown] = await Promise.all([
      client.readContract({ address: token, abi: demoTokenAbi, functionName: "faucetAmount" }),
      client.readContract({
        address: token,
        abi: demoTokenAbi,
        functionName: "lastFaucet",
        args: [account],
      }),
      client.readContract({ address: token, abi: demoTokenAbi, functionName: "FAUCET_COOLDOWN" }),
    ]);
    return { amount, availableAt: last === 0n ? 0 : Number(last + cooldown) };
  } catch {
    return undefined;
  }
}

export const claimFaucet = (ctx: Ctx, token: Address) =>
  send(ctx, "faucet", [], token, demoTokenAbi);

export const publishOrder = (ctx: Ctx, entry: Pick<BookEntry, "order" | "signature">) =>
  send(ctx, "postOrder", [entry.order, entry.signature]);
