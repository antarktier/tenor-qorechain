import assert from "node:assert/strict";
import {
  authorizationMessage,
  encodeOrder,
  EVM_CHAIN_ID,
  ExerciseStyle,
  Op,
  OptionType,
  orderHash,
  orderMessage,
  seriesId,
  tenorAbi,
  type Authorization,
  type Order,
  type SeriesParams,
} from "@tenor/core";
import { mockSignature } from "@tenor/core/devnet";
import { signOrder, verifyPayload } from "@tenor/core/sign";
import { bytesToHex, zeroAddress, type Address, type Hex } from "viem";
import { devAccounts, startLocal, tokenAbi } from "../../scripts/local-chain";
import { api } from "../src/api";
import { collectAll } from "../src/collector";
import { config } from "../src/config";
import { sqliteStore } from "../src/sqlite";

/** LOCAL DEVNET end-to-end protocol + API run: issue, trade, exercise, expire, reclaim. */
const chain = await startLocal();
const { pub, wallet, test, deployment } = chain;
try {
  const tenor = deployment.tenor;
  const [weth, usdc] = deployment.tokens.map((t) => t.address);
  const [, alice, bob] = devAccounts;
  const cfg = config({
    TENOR_NETWORK: "local",
    TENOR_RPC_URL: chain.rpc,
    TENOR_CONTRACT: tenor,
    TENOR_DEPLOY_BLOCK: String(deployment.deployBlock),
    TENOR_TOKENS: JSON.stringify(deployment.tokens),
    TENOR_EXPLORER: "local",
  });
  const store = sqliteStore(":memory:");
  let clock = 0;
  const handler = api(store, cfg, { now: () => clock });
  const call = async (path: string, init?: RequestInit) => {
    const res = await handler(new Request(`http://api.test${path}`, init));
    return { status: res.status, body: (await res.json()) as any };
  };
  const send = async (
    i: number,
    address: Address,
    abi: any,
    functionName: string,
    args: unknown[],
  ) => {
    const hash = await wallet(i).writeContract({ address, abi, functionName, args } as never);
    const r = await pub.waitForTransactionReceipt({ hash });
    assert.equal(r.status, "success", `${functionName} reverted`);
    return r;
  };
  const sigFor = (who: (typeof devAccounts)[number], message: Hex) =>
    mockSignature(bytesToHex(who.pq.publicKey), message);
  const block = await pub.getBlock();
  clock = Number(block.timestamp);
  let nonce = 100n;
  const authFor = (
    who: (typeof devAccounts)[number],
    over: Partial<Authorization>,
  ): Authorization => ({
    op: Op.Write,
    account: who.address,
    verifyingContract: tenor,
    chainId: EVM_CHAIN_ID,
    seriesId: ("0x" + "0".repeat(64)) as Hex,
    asset: zeroAddress,
    quantity: 0n,
    limit: 0n,
    recipient: who.address,
    flags: 0n,
    nonce: nonce++,
    deadline: block.timestamp + 3600n,
    ...over,
  });

  // Series factory: TS and Solidity derive the same deterministic id.
  const params: SeriesParams = {
    underlying: weth,
    strikeAsset: usdc,
    strikePrice: 2000n * 10n ** 6n,
    contractSize: 10n ** 17n,
    expiry: block.timestamp + 7200n,
    optionType: OptionType.Call,
    exerciseStyle: ExerciseStyle.American,
  };
  const id = seriesId(params);
  assert.equal(
    await pub.readContract({
      address: tenor,
      abi: tenorAbi,
      functionName: "seriesIdOf",
      args: [params],
    }),
    id,
  );
  await send(0, tenor, tenorAbi, "createSeries", [params]);

  // Collateral: faucet, approve, deposit.
  for (const [i, who, token] of [
    [1, alice, weth],
    [2, bob, usdc],
  ] as const) {
    await send(i, token, tokenAbi, "faucet", []);
    await send(i, token, tokenAbi, "approve", [tenor, 2n ** 255n]);
    const bal = await pub.readContract({
      address: token,
      abi: tokenAbi,
      functionName: "balanceOf",
      args: [who.address],
    });
    await send(i, tenor, tenorAbi, "deposit", [token, bal, who.address]);
  }

  // Primary issuance order signed with a real ML-DSA-87 key (verified locally), mock signature on Anvil.
  const order: Order = {
    maker: alice.address,
    verifyingContract: tenor,
    chainId: EVM_CHAIN_ID,
    seriesId: id,
    isBuy: false,
    writeOnFill: true,
    quantity: 3n,
    premiumPerOption: 25n * 10n ** 6n,
    premiumToken: usdc,
    nonce: nonce++,
    deadline: block.timestamp + 3600n,
  };
  const real = signOrder(order, alice.pq.secretKey);
  assert.ok(
    verifyPayload(encodeOrder(order), real, alice.pq.publicKey),
    "real ML-DSA-87 order signature",
  );
  const makerSig = sigFor(alice, orderMessage(order));
  assert.equal(
    await pub.readContract({
      address: tenor,
      abi: tenorAbi,
      functionName: "hashOrder",
      args: [order],
    }),
    orderHash(order),
  );
  const wire = Object.fromEntries(
    Object.entries(order).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v]),
  );
  const bad = await call("/orders", {
    method: "POST",
    body: JSON.stringify({ order: wire, signature: sigFor(bob, orderMessage(order)) }),
  });
  assert.equal(bad.status, 400, "forged maker signature rejected");
  const posted = await call("/orders", {
    method: "POST",
    body: JSON.stringify({ order: wire, signature: makerSig }),
  });
  assert.equal(posted.status, 201, JSON.stringify(posted.body));
  assert.equal(posted.body.hash, orderHash(order));

  // Taker fill (partial), then partial exercise.
  const fill = authFor(bob, {
    op: Op.Fill,
    seriesId: id,
    asset: usdc,
    quantity: 2n,
    limit: BigInt(orderHash(order)),
  });
  await send(2, tenor, tenorAbi, "fillOrder", [
    order,
    makerSig,
    fill,
    sigFor(bob, authorizationMessage(fill)),
  ]);
  const ex = authFor(bob, { op: Op.Exercise, seriesId: id, quantity: 1n, limit: 200n * 10n ** 6n });
  const exReceipt = await send(2, tenor, tenorAbi, "exercise", [
    ex,
    sigFor(bob, authorizationMessage(ex)),
  ]);
  console.log(`exercise gas ${exReceipt.gasUsed}`);

  await collectAll(store, cfg);
  const open = await call(`/orders?seriesId=${id}`);
  assert.equal(open.body.length, 1);
  assert.equal(open.body[0].filled, "2");
  const series = await call("/series");
  assert.equal(series.body[0].openInterest, "1");
  assert.equal(series.body[0].exercised, "1");
  const bobPos = await call(`/positions/${bob.address}`);
  assert.deepEqual(bobPos.body[0], {
    seriesId: id,
    long: "1",
    short: "0",
    premiumPaid: "50000000",
    premiumReceived: "0",
  });
  const alicePos = await call(`/positions/${alice.address}`);
  assert.equal(alicePos.body[0].short, "2");
  assert.equal(alicePos.body[0].premiumReceived, "50000000");
  const records = await call(`/settlements?seriesId=${id}`);
  assert.ok(records.body.some((e: any) => e.name === "Exercised" && e.amountA === "200000000"));

  // Expiration and reclamation.
  await test.increaseTime({ seconds: 7300 });
  await test.mine({ blocks: 1 });
  const rc = authFor(alice, {
    op: Op.Reclaim,
    seriesId: id,
    quantity: 2n,
    deadline: block.timestamp + 100_000n,
  });
  await send(1, tenor, tenorAbi, "reclaim", [rc, sigFor(alice, authorizationMessage(rc))]);
  const state = await pub.readContract({
    address: tenor,
    abi: tenorAbi,
    functionName: "seriesState",
    args: [id],
  });
  assert.equal(state.poolUnderlying, 0n);
  assert.equal(state.poolStrike, 0n);
  assert.ok(state.finalized);
  await collectAll(store, cfg);
  assert.equal((await call(`/positions/${alice.address}`)).body[0].short, "0");
  assert.equal((await call("/health")).body.ok, true);
  console.log("LOCAL DEVNET integration passed");
} finally {
  chain.stop();
}
