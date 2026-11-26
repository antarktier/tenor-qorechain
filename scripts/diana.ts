import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import {
  encodeAuthorization,
  encodeOrder,
  EVM_CHAIN_ID,
  ExerciseStyle,
  NATIVE_CHAIN_ID,
  Op,
  OptionType,
  orderHash,
  seriesId,
  tenorAbi,
  type Authorization,
  type Order,
  type SeriesParams,
} from "@tenor/core";
import { signAuthorization, signOrder, verifyPayload } from "@tenor/core/sign";
import {
  calculateFee,
  generateMnemonic,
  msg,
  openEvmWindowMsg,
  qorechainRegistry,
  RestClient,
  signClassicalEth,
  signHybridEth,
  waitForTx,
} from "@qorechain/sdk";
import {
  ALGORITHM_ML_DSA_87,
  addressFromBytes,
  buildRegisterPqKeyMessage,
  deriveCanonicalPqKey,
  deriveClassicalKey,
} from "@qorechain/qoresign";
import {
  broadcastTx,
  fetchEvmWindow,
  fetchPqKeyStatus,
  resolveSignBytesVersion,
} from "@qorechain/qoresign/network";
import {
  bytesToHex,
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeDeployData,
  encodeFunctionData,
  formatUnits,
  getAddress,
  hexToBytes,
  http,
  parseEventLogs,
  zeroAddress,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { artifact, tokenAbi } from "./local-chain";

/**
 * Diana testnet operations for Tenor. Every authorization below is a real ML-DSA-87 signature,
 * verified on chain by the pqcVerify precompile.
 *
 *   bun run diana:accounts | diana:status | diana:register | diana:fund | diana:windows [--deploy]
 *   bun run diana:deploy | diana:lifecycle [--phase=open|close]
 */
const rest = process.env.DIANA_REST_URL ?? "https://api-testnet.qore.host";
const rpc = process.env.DIANA_RPC_URL ?? "https://evm-testnet.qore.host";
const explorer = "https://explore.qore.network";
const chain = defineChain({
  id: Number(EVM_CHAIN_ID),
  name: "QoreChain Diana",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [rpc] } },
});
const evm = createPublicClient({ chain, transport: http(rpc, { retryCount: 2 }) });
const lcd = new RestClient(rest);
const registry = qorechainRegistry();
const roles = ["deployer", "writer", "holder"] as const;
type Role = (typeof roles)[number];
const accountsPath = "keys/diana-accounts.json";
const deploymentPath = "deployments/diana.json";
const lifecyclePath = "deployments/diana-lifecycle.json";
/** Funding source: the user's existing, PQC-registered deployer (Plinth). Capped spend. */
const fundingPath =
  process.env.TENOR_FUNDING_ACCOUNTS ?? "/workspace/plinth/keys/diana-accounts.json";
const FUNDING_CAP_UQOR = BigInt(process.env.TENOR_FUNDING_CAP_UQOR ?? "3000000");
const targets: Record<Role, bigint> = { deployer: 1_400_000n, writer: 600_000n, holder: 600_000n };

function read<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}
function save(path: string, data: unknown, secret = false) {
  const temp = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  const text = JSON.stringify(data, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2) + "\n";
  writeFileSync(temp, text, { mode: secret ? 0o600 : 0o644, flag: "wx" });
  renameSync(temp, path);
}

function identity(role: string, mnemonic: string) {
  const classical = deriveClassicalKey({ mnemonic, type: "eth_secp256k1" });
  const privateKey = bytesToHex(classical.privateKey);
  const account = privateKeyToAccount(privateKey);
  const { bech32 } = addressFromBytes(hexToBytes(account.address));
  const pqc = deriveCanonicalPqKey({ mnemonic, address: bech32 });
  return { role, account, address: account.address, bech32, classical, pqc, privateKey };
}
type Identity = ReturnType<typeof identity>;

function loadAccounts(): Record<Role, Identity> {
  assert(existsSync(accountsPath), "Run bun run diana:accounts first");
  const m = read<Record<Role, string>>(accountsPath);
  return Object.fromEntries(roles.map((r) => [r, identity(r, m[r])])) as Record<Role, Identity>;
}

const nativeFee = () => calculateFee("350000", process.env.DIANA_NATIVE_GAS_PRICE ?? "0.15uqor");
const nativeCost = () => BigInt(nativeFee().amount[0].amount);
async function nativeBalance(who: Identity) {
  return BigInt((await lcd.getBalance(who.bech32, "uqor")).balance.amount);
}
const keyStatus = (who: Identity) => fetchPqKeyStatus({ rest, address: who.bech32 });

async function requireRegistered(who: Identity) {
  const s = await keyStatus(who);
  assert(
    s.registered &&
      s.algorithmId === ALGORITHM_ML_DSA_87 &&
      s.possessionProven === true &&
      s.publicKey &&
      Buffer.from(s.publicKey).equals(Buffer.from(who.pqc.publicKey)),
    `${who.role}: ML-DSA-87 key not registered with proof of possession`,
  );
}

async function sendNative(
  who: Identity,
  message: ReturnType<typeof buildRegisterPqKeyMessage>,
  hybrid: boolean,
) {
  const fee = nativeFee();
  type Auth = { address: string; account_number?: string; sequence?: string };
  const { account } = await lcd.get<{ account: Auth & { base_account?: Auth } }>(
    `/cosmos/auth/v1beta1/accounts/${who.bech32}`,
  );
  const base = account.base_account ?? account;
  const signed = (hybrid ? signHybridEth : signClassicalEth)({
    account: {
      privateKey: who.privateKey,
      publicKey: bytesToHex(who.classical.publicKey),
      pqc: who.pqc,
    },
    chainId: NATIVE_CHAIN_ID,
    accountNumber: BigInt(base.account_number ?? "0"),
    sequence: BigInt(base.sequence ?? "0"),
    fee,
    messages: [message],
    signBytesVersion: hybrid
      ? await resolveSignBytesVersion({ rest, chainId: NATIVE_CHAIN_ID })
      : undefined,
  });
  const result = await broadcastTx({ rest, txBytes: signed.txRawBytes });
  assert(
    result.code === 0,
    `Native broadcast rejected (${result.codespace}/${result.code}): ${result.log}`,
  );
  console.log(`${who.role}: ${explorer}/tx/${result.txhash}`);
  await waitForTx(lcd, result.txhash);
  return result.txhash;
}

async function status(accounts: Record<Role, Identity>) {
  for (const who of Object.values(accounts)) {
    const [uqor, pq, window] = await Promise.all([
      nativeBalance(who),
      keyStatus(who),
      fetchEvmWindow({ rest, address: who.bech32 }),
    ]);
    console.log(
      JSON.stringify(
        {
          role: who.role,
          qor: who.bech32,
          evm: who.address,
          balanceQor: formatUnits(uqor, 6),
          pq: { registered: pq.registered, possessionProven: pq.possessionProven },
          window: {
            live: window.live,
            remainingTxs: window.remainingTxs,
            remainingBlocks: window.remainingBlocks,
            remainingValue: window.remainingValue,
          },
        },
        (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v),
      ),
    );
  }
}

async function register(accounts: Record<Role, Identity>) {
  for (const who of Object.values(accounts)) {
    if ((await keyStatus(who)).registered) {
      await requireRegistered(who);
      console.log(`${who.role}: ML-DSA-87 already registered`);
      continue;
    }
    const balance = await nativeBalance(who);
    if (balance < nativeCost()) {
      console.log(`${who.role}: fund ${who.bech32} first`);
      process.exitCode = 1;
      continue;
    }
    const message = buildRegisterPqKeyMessage({
      chainId: NATIVE_CHAIN_ID,
      account: who.bech32,
      pqKey: who.pqc,
      classicalPublicKey: who.classical.publicKey,
    });
    await sendNative(who, message, false);
    await requireRegistered(who);
  }
}

async function fund(accounts: Record<Role, Identity>, upgradeOnly: boolean) {
  assert(existsSync(fundingPath), `Funding account file ${fundingPath} not found`);
  const source = identity("funder", read<Record<string, string>>(fundingPath).deployer);
  await requireRegistered(source);
  const plan: { who: Identity; amount: bigint }[] = [];
  for (const who of upgradeOnly ? [accounts.deployer] : Object.values(accounts)) {
    const target = upgradeOnly ? await upgradeCost(who, deployment()) : targets[who.role as Role];
    const missing = target - (await nativeBalance(who));
    if (missing > 0n) plan.push({ who, amount: missing });
  }
  const total = plan.reduce((s, p) => s + p.amount, 0n);
  assert(
    total <= FUNDING_CAP_UQOR,
    `Plan needs ${formatUnits(total, 6)} QOR, above the ${formatUnits(FUNDING_CAP_UQOR, 6)} QOR cap`,
  );
  assert(
    (await nativeBalance(source)) >= 1_000_000n + total + nativeCost() * BigInt(plan.length),
    "Funding account balance too low",
  );
  for (const { who, amount } of plan) {
    const message = registry.encodeAsAny(
      msg.bank.send({
        fromAddress: source.bech32,
        toAddress: who.bech32,
        amount: [{ denom: "uqor", amount: String(amount) }],
      }),
    );
    await sendNative(source, message as never, true);
    console.log(`funded ${who.role} ${who.bech32} with ${formatUnits(amount, 6)} QOR`);
  }
  if (plan.length === 0) console.log("All Tenor accounts already funded");
}

interface Deployment {
  network: "diana";
  chainId: number;
  rpc: string;
  explorer: string;
  tenor?: Address;
  deployBlock?: number;
  owner?: Address;
  tokens: { address: Address; symbol: string; decimals: number; txHash: Hex }[];
  tenorTx?: Hex;
  version?: number;
  series: { id: Hex; label: string; txHash: Hex }[];
}
function deployment(): Deployment {
  if (existsSync(deploymentPath)) return read<Deployment>(deploymentPath);
  return { network: "diana", chainId: chain.id, rpc, explorer, tokens: [], series: [] };
}

async function windows(accounts: Record<Role, Identity>, creation: boolean, deployerOnly = false) {
  const d = deployment();
  const contracts = [d.tenor, ...d.tokens.map((t) => t.address)]
    .filter((a): a is Address => !!a)
    .map(getAddress);
  if (!creation)
    assert(d.tenor, "Deploy first (bun run diana:windows --deploy, then diana:deploy)");
  const selected = creation || deployerOnly ? [accounts.deployer] : Object.values(accounts);
  for (const who of selected) {
    await requireRegistered(who);
    const maxTxs = BigInt(creation ? 4 : who.role === "deployer" ? 16 : 12);
    const message = openEvmWindowMsg({
      sender: who.bech32,
      blocks: BigInt(process.env.DIANA_WINDOW_BLOCKS ?? "3000"),
      maxTxs,
      maxValue: BigInt(
        process.env.DIANA_WINDOW_MAX_UQOR ?? (who.role === "deployer" ? "1200000" : "450000"),
      ),
      allowedTargets: creation ? [] : contracts,
    });
    await sendNative(who, registry.encodeAsAny(message) as never, true);
  }
}

async function sendEvm(
  who: Identity,
  label: string,
  args: { to?: Address; data: Hex },
  quoted?: { gas: bigint; price: bigint },
) {
  const wallet = createWalletClient({
    account: who.account,
    chain,
    transport: http(rpc, { retryCount: 0 }),
  });
  // Windows cap the up-front gas charge (limit x price), so use a tight limit: estimate + 15%.
  const price = quoted?.price ?? (await evm.getGasPrice());
  const gas =
    quoted?.gas ??
    ((await evm.estimateGas({ account: who.account, gasPrice: price, ...args })) * 115n) / 100n;
  const hash = await wallet.sendTransaction({
    ...args,
    gas,
    maxFeePerGas: (price * 12n) / 10n,
    maxPriorityFeePerGas: price / 100n,
  });
  const receipt = await evm.waitForTransactionReceipt({ hash, timeout: 120_000 });
  assert.equal(receipt.status, "success", `${label} reverted: ${explorer}/tx/${hash}`);
  console.log(`${label}: ${explorer}/tx/${hash} (gas ${receipt.gasUsed})`);
  return receipt;
}

function upgradeData(who: Identity, d: Deployment) {
  return encodeDeployData({
    abi: tenorAbi,
    bytecode: artifact("Tenor").bytecode.object,
    args: [who.address, d.tokens.map((t) => t.address)],
  });
}

async function upgradeCost(who: Identity, d: Deployment) {
  return (await upgradeQuote(who, d)).gasUqor + nativeCost();
}

async function upgradeQuote(who: Identity, d: Deployment) {
  const data = upgradeData(who, d);
  const price = await evm.getGasPrice();
  const estimated = await evm.estimateGas({ gasPrice: 0n, data });
  const gas = (estimated * 115n) / 100n;
  const gasUqor = (gas * ((price * 12n) / 10n) + 999_999_999_999n) / 1_000_000_000_000n;
  return { price, gas, gasUqor };
}

async function upgrade(accounts: Record<Role, Identity>, quote: boolean) {
  const d = deployment();
  const who = accounts.deployer;
  assert(
    d.tenor && d.tokens.length === 2 && d.version !== 2,
    "Expected an existing version 1 deployment",
  );
  const data = upgradeData(who, d);
  const fees = await upgradeQuote(who, d);
  const activeWindow = await fetchEvmWindow({ rest, address: who.bech32 });
  const reuse =
    activeWindow.live &&
    BigInt(activeWindow.remainingValue) >= fees.gasUqor &&
    activeWindow.allowedTargets.length === 0;
  const required = fees.gasUqor + (reuse ? 0n : nativeCost());
  const balance = await nativeBalance(who);
  console.log(
    JSON.stringify({
      native: who.bech32,
      evm: who.address,
      balanceQor: formatUnits(balance, 6),
      requiredQor: formatUnits(required, 6),
      shortfallQor: formatUnits(required > balance ? required - balance : 0n, 6),
    }),
  );
  if (quote) return;
  assert(balance >= required, "Insufficient Tenor deployer balance");
  if (!reuse) await windows(accounts, true);
  const result = await sendEvm(who, "deploy Tenor v2", { data }, fees);
  save("deployments/diana-v1.json", d);
  save(deploymentPath, {
    ...d,
    tenor: getAddress(result.contractAddress!),
    owner: who.address,
    deployBlock: Number(result.blockNumber),
    tenorTx: result.transactionHash,
    version: 2,
    series: [],
  });
}

async function deploy(accounts: Record<Role, Identity>) {
  const d = deployment();
  const who = accounts.deployer;
  const token = artifact("TenorDemoToken");
  const specs = [
    ["Tenor Wrapped Ether", "tWETH", 18, 10n ** 19n],
    ["Tenor USD Coin", "tUSDC", 6, 50_000n * 10n ** 6n],
  ] as const;
  for (const [name, symbol, decimals, faucet] of specs) {
    if (d.tokens.some((t) => t.symbol === symbol)) continue;
    const r = await sendEvm(who, `deploy ${symbol}`, {
      data: (encodeDeployData as (a: unknown) => Hex)({
        abi: token.abi,
        bytecode: token.bytecode.object,
        args: [name, symbol, decimals, faucet],
      }),
    });
    d.tokens.push({
      address: getAddress(r.contractAddress!),
      symbol,
      decimals,
      txHash: r.transactionHash,
    });
    save(deploymentPath, d);
  }
  if (!d.tenor) {
    const r = await sendEvm(who, "deploy Tenor", {
      data: encodeDeployData({
        abi: tenorAbi,
        bytecode: artifact("Tenor").bytecode.object,
        args: [who.address, d.tokens.map((t) => t.address)],
      }),
    });
    d.tenor = getAddress(r.contractAddress!);
    d.version = 2;
    d.deployBlock = Number(r.blockNumber);
    d.owner = who.address;
    d.tenorTx = r.transactionHash;
    save(deploymentPath, d);
  }
  console.log(`Tenor: ${explorer}/address/${d.tenor}`);
}

async function seed(accounts: Record<Role, Identity>) {
  const d = deployment();
  const tenor = d.tenor;
  const [underlying, strikeAsset] = d.tokens.map((token) => token.address);
  assert(tenor && underlying && strikeAsset, "Deploy Tenor first");
  if (d.series.length > 0) return;
  const expiry = (await evm.getBlock()).timestamp + 28n * 86400n;
  await windows(accounts, false, true);
  for (const optionType of [OptionType.Call, OptionType.Put]) {
    const params: SeriesParams = {
      underlying,
      strikeAsset,
      strikePrice: 2_000_000_000n,
      contractSize: 10n ** 18n,
      expiry,
      optionType,
      exerciseStyle: ExerciseStyle.American,
    };
    const tx = await sendEvm(accounts.deployer, "create benchmark series", {
      to: tenor,
      data: encodeFunctionData({ abi: tenorAbi, functionName: "createSeries", args: [params] }),
    });
    d.series.push({
      id: seriesId(params),
      txHash: tx.transactionHash,
      label: optionType === OptionType.Call ? "tWETH 2000 call" : "tWETH 2000 put",
    });
    save(deploymentPath, d);
  }
}

async function publishBenchmarkAsk(accounts: Record<Role, Identity>) {
  const d = deployment();
  const tenor = d.tenor;
  const [underlying, premiumToken] = d.tokens.map((t) => t.address);
  const series = d.series.find((s) => s.label === "tWETH 2000 call");
  assert(
    tenor && d.version === 2 && series && underlying && premiumToken,
    "Seed the v2 series first",
  );
  const who = accounts.deployer;
  const balance = await nativeBalance(who);
  assert(balance >= 100_000n, "Benchmark order requires 0.1 QOR available");
  const window = await fetchEvmWindow({ rest, address: who.bech32 });
  assert(window.live && Number(window.remainingTxs) >= 4, "Open a scoped EVM window first");
  const token = artifact("TenorDemoToken");
  const amount = 10n ** 18n;
  const free = await evm.readContract({
    address: tenor,
    abi: tenorAbi,
    functionName: "balanceOfToken",
    args: [who.address, underlying],
  });
  if (free < amount) {
    const balanceOf = (await evm.readContract({
      address: underlying,
      abi: token.abi as never,
      functionName: "balanceOf",
      args: [who.address],
    } as never)) as bigint;
    if (balanceOf < amount)
      await sendEvm(who, "claim benchmark collateral", {
        to: underlying,
        data: encodeFunctionData({ abi: token.abi as never, functionName: "faucet" } as never),
      });
    await sendEvm(who, "approve benchmark collateral", {
      to: underlying,
      data: encodeFunctionData({
        abi: token.abi as never,
        functionName: "approve",
        args: [tenor, amount],
      } as never),
    });
    await sendEvm(who, "deposit benchmark collateral", {
      to: tenor,
      data: encodeFunctionData({
        abi: tenorAbi,
        functionName: "deposit",
        args: [underlying, amount, who.address],
      }),
    });
  }
  const params = await evm.readContract({
    address: tenor,
    abi: tenorAbi,
    functionName: "seriesParams",
    args: [series.id],
  });
  const order: Order = {
    maker: who.address,
    verifyingContract: tenor,
    chainId: EVM_CHAIN_ID,
    seriesId: series.id,
    isBuy: false,
    writeOnFill: true,
    quantity: 1n,
    premiumPerOption: 50_000_000n,
    premiumToken,
    nonce: nonce(),
    deadline: params.expiry,
  };
  const signature = signOrder(order, who.pqc.secretKey);
  await sendEvm(who, "publish benchmark primary ask", {
    to: tenor,
    data: encodeFunctionData({
      abi: tenorAbi,
      functionName: "postOrder",
      args: [order, signature],
    }),
  });
}

const nonce = () => BigInt("0x" + randomBytes(8).toString("hex"));

function auth(
  who: Identity,
  tenor: Address,
  deadline: bigint,
  over: Partial<Authorization>,
): Authorization {
  return {
    op: Op.Write,
    account: who.address,
    verifyingContract: tenor,
    chainId: EVM_CHAIN_ID,
    seriesId: `0x${"0".repeat(64)}`,
    asset: zeroAddress,
    quantity: 0n,
    limit: 0n,
    recipient: who.address,
    flags: 0n,
    nonce: nonce(),
    deadline,
    ...over,
  };
}
function signed(who: Identity, a: Authorization) {
  const sig = signAuthorization(a, who.pqc.secretKey);
  assert(
    verifyPayload(encodeAuthorization(a), sig, who.pqc.publicKey),
    "local ML-DSA-87 verification failed",
  );
  return sig;
}

/** Real lifecycle on Diana: series, collateral, primary issuance, secondary trade, exercise, cancel, expiry, reclaim. */
async function lifecycle(accounts: Record<Role, Identity>, phase: string) {
  const d = deployment();
  assert(d.tenor && d.tokens.length === 2, "Run diana:deploy first");
  const tenor = d.tenor;
  const [weth, usdc] = d.tokens.map((t) => t.address);
  const { deployer, writer, holder } = accounts;
  const log: Record<string, unknown> = existsSync(lifecyclePath) ? read(lifecyclePath) : {};
  const record = (step: string, r: TransactionReceipt) => {
    log[step] = {
      tx: r.transactionHash,
      url: `${explorer}/tx/${r.transactionHash}`,
      gasUsed: r.gasUsed.toString(),
      block: Number(r.blockNumber),
    };
    save(lifecyclePath, log);
  };
  const call = (
    who: Identity,
    step: string,
    functionName: string,
    args: unknown[],
    to: Address = tenor,
    abi: unknown = tenorAbi,
  ) =>
    sendEvm(who, step, {
      to,
      data: (encodeFunctionData as (a: unknown) => Hex)({ abi, functionName, args }),
    }).then((r) => {
      record(step, r);
      return r;
    });
  const now = (await evm.getBlock()).timestamp;

  if (phase === "open") {
    // Options chain for the public terminal: calls and puts at three strikes, 14 and 28 days.
    const usd = (n: number) => BigInt(n) * 10n ** 6n;
    const day = 86_400n;
    const base = (now / day + 1n) * day; // midnight UTC
    const chainSeries: { label: string; p: SeriesParams }[] = [];
    for (const days of [14n, 28n])
      for (const strike of [1800, 2000, 2200])
        for (const optionType of [OptionType.Call, OptionType.Put])
          chainSeries.push({
            label: `tWETH ${days}d ${strike} ${optionType === OptionType.Call ? "C" : "P"}`,
            p: {
              underlying: weth,
              strikeAsset: usdc,
              strikePrice: usd(strike),
              contractSize: 10n ** 17n,
              expiry: base + days * day + 8n * 3600n,
              optionType,
              exerciseStyle: ExerciseStyle.American,
            },
          });
    // Short-dated series so the full expiry -> reclaim path can be demonstrated within the window.
    const shortCall: SeriesParams = {
      underlying: weth,
      strikeAsset: usdc,
      strikePrice: usd(2000),
      contractSize: 10n ** 17n,
      expiry: now + 1800n,
      optionType: OptionType.Call,
      exerciseStyle: ExerciseStyle.American,
    };
    chainSeries.push({ label: "tWETH 30m 2000 C (lifecycle)", p: shortCall });
    for (const { label, p } of chainSeries) {
      const id = seriesId(p);
      if (d.series.some((s) => s.id === id)) continue;
      const state = await evm.readContract({
        address: tenor,
        abi: tenorAbi,
        functionName: "seriesState",
        args: [id],
      });
      if (state.exists) continue;
      const r = await call(deployer, `createSeries ${label}`, "createSeries", [p]);
      d.series.push({ id, label, txHash: r.transactionHash });
      save(deploymentPath, d);
    }
    const id = seriesId(shortCall);
    const putId = seriesId(chainSeries.find((s) => s.label === "tWETH 28d 1800 P")!.p);

    // Collateral: faucet + approve + deposit.
    await call(writer, "writer faucet tWETH", "faucet", [], weth, tokenAbi);
    await call(writer, "writer approve tWETH", "approve", [tenor, 2n ** 255n], weth, tokenAbi);
    await call(writer, "writer deposit tWETH", "deposit", [weth, 10n ** 19n, writer.address]);
    await call(holder, "holder faucet tUSDC", "faucet", [], usdc, tokenAbi);
    await call(holder, "holder approve tUSDC", "approve", [tenor, 2n ** 255n], usdc, tokenAbi);
    await call(holder, "holder deposit tUSDC", "deposit", [
      usdc,
      50_000n * 10n ** 6n,
      holder.address,
    ]);

    const deadline = now + 3600n;
    // Primary issuance: writer signs a sell order that writes options on fill (ML-DSA-87).
    const order: Order = {
      maker: writer.address,
      verifyingContract: tenor,
      chainId: EVM_CHAIN_ID,
      seriesId: id,
      isBuy: false,
      writeOnFill: true,
      quantity: 10n,
      premiumPerOption: 12n * 10n ** 6n,
      premiumToken: usdc,
      nonce: nonce(),
      deadline,
    };
    const makerSig = signOrder(order, writer.pqc.secretKey);
    assert(verifyPayload(encodeOrder(order), makerSig, writer.pqc.publicKey));
    if (d.version === 2) await call(writer, "publish primary ask", "postOrder", [order, makerSig]);
    log.order = { hash: orderHash(order) };
    save(lifecyclePath, log);

    const fill = auth(holder, tenor, deadline, {
      op: Op.Fill,
      seriesId: id,
      asset: usdc,
      quantity: 4n,
      limit: BigInt(orderHash(order)),
    });
    await call(holder, "holder fills 4 of 10 (primary issuance, premium settlement)", "fillOrder", [
      order,
      makerSig,
      fill,
      signed(holder, fill),
    ]);
    const ex = auth(holder, tenor, deadline, {
      op: Op.Exercise,
      seriesId: id,
      quantity: 1n,
      limit: 200n * 10n ** 6n,
    });
    await call(holder, "holder exercises 1 (physical settlement)", "exercise", [
      ex,
      signed(holder, ex),
    ]);
    const tr = auth(holder, tenor, deadline, {
      op: Op.Transfer,
      seriesId: id,
      quantity: 1n,
      recipient: writer.address,
    });
    await call(holder, "holder transfers 1 long to writer", "transferPosition", [
      tr,
      signed(holder, tr),
    ]);
    const cx = auth(writer, tenor, deadline, { op: Op.Cancel, seriesId: id, quantity: 1n });
    await call(writer, "writer cancels 1 matched pair", "cancel", [cx, signed(writer, cx)]);
    // Secondary market: holder sells 1 existing long back to writer via a signed sell order.
    const resale: Order = {
      ...order,
      maker: holder.address,
      writeOnFill: false,
      quantity: 1n,
      premiumPerOption: 15n * 10n ** 6n,
      nonce: nonce(),
    };
    const resaleSig = signOrder(resale, holder.pqc.secretKey);
    const wFill = auth(writer, tenor, deadline, {
      op: Op.Fill,
      seriesId: id,
      asset: usdc,
      quantity: 1n,
      limit: BigInt(orderHash(resale)),
    });
    log.resale = { hash: orderHash(resale) };
    save(lifecyclePath, log);
    // Writer needs tUSDC for the premium: faucet it.
    await call(writer, "writer faucet tUSDC", "faucet", [], usdc, tokenAbi);
    await call(writer, "writer approve tUSDC", "approve", [tenor, 2n ** 255n], usdc, tokenAbi);
    await call(writer, "writer deposit tUSDC", "deposit", [usdc, 100n * 10n ** 6n, writer.address]);
    await call(writer, "writer buys 1 long on the secondary market", "fillOrder", [
      resale,
      resaleSig,
      wFill,
      signed(writer, wFill),
    ]);
    // A put position on the 28-day chain so the public portfolio shows both rights.
    const wp = auth(holder, tenor, deadline, {
      op: Op.Write,
      seriesId: putId,
      quantity: 2n,
      recipient: holder.address,
    });
    await call(holder, "holder writes 2 puts (strike collateral)", "write", [
      wp,
      signed(holder, wp),
    ]);
    log.shortSeries = { id, expiry: Number(shortCall.expiry) };
    save(lifecyclePath, log);
    console.log(
      `Open phase done. Run diana:lifecycle --phase=close after ${new Date(Number(shortCall.expiry) * 1000).toISOString()}`,
    );
    return;
  }

  // Close phase: expiry and collateral reclamation.
  const short = log.shortSeries as { id: Hex; expiry: number } | undefined;
  assert(short, "Run the open phase first");
  assert(
    Number(now) >= short.expiry,
    `Series expires at ${new Date(short.expiry * 1000).toISOString()}`,
  );
  await call(deployer, "finalize expired series", "finalize", [short.id]);
  const claims = await evm.readContract({
    address: tenor,
    abi: tenorAbi,
    functionName: "shortOf",
    args: [short.id, writer.address],
  });
  const rc = auth(writer, tenor, now + 3600n, {
    op: Op.Reclaim,
    seriesId: short.id,
    quantity: claims,
  });
  const r = await call(writer, "writer reclaims collateral + exercise proceeds", "reclaim", [
    rc,
    signed(writer, rc),
  ]);
  const events = parseEventLogs({ abi: tenorAbi, logs: r.logs, eventName: "Reclaimed" });
  console.log(
    `Reclaimed ${events[0]?.args.underlyingOut} tWETH wei and ${events[0]?.args.strikeOut} tUSDC units`,
  );
  const state = await evm.readContract({
    address: tenor,
    abi: tenorAbi,
    functionName: "seriesState",
    args: [short.id],
  });
  assert(state.finalized && state.shortSupply === 0n, "series pool not fully released");
}

async function main() {
  const [command, ...flags] = process.argv.slice(2).filter((a) => a !== "--");
  const commands = [
    "accounts",
    "status",
    "register",
    "fund",
    "windows",
    "deploy",
    "seed",
    "lifecycle",
  ];
  assert(commands.includes(command), `Choose: ${commands.join(", ")}`);
  mkdirSync("keys", { recursive: true, mode: 0o700 });
  mkdirSync("deployments", { recursive: true });
  if (command === "accounts") {
    if (!existsSync(accountsPath))
      save(accountsPath, Object.fromEntries(roles.map((r) => [r, generateMnemonic(256)])), true);
    for (const who of Object.values(loadAccounts()))
      console.log(
        `${who.role} ${who.bech32} ${who.address} target ${formatUnits(targets[who.role as Role], 6)} QOR`,
      );
    return;
  }
  const accounts = loadAccounts();
  const id = await evm.getChainId();
  assert.equal(id, chain.id, "Expected Diana EVM chain 9800");
  const lock = "keys/.diana-lock";
  if (command !== "status") {
    assert(!existsSync(lock), "Another Diana command is running (keys/.diana-lock)");
    mkdirSync(lock);
  }
  try {
    if (command === "status") return await status(accounts);
    if (command === "register") return await register(accounts);
    if (command === "fund") return await fund(accounts, flags.includes("--upgrade"));
    if (command === "windows") return await windows(accounts, flags.includes("--deploy"));
    if (command === "deploy")
      return flags.includes("--upgrade")
        ? await upgrade(accounts, flags.includes("--quote"))
        : await deploy(accounts);
    if (command === "seed")
      return flags.includes("--ask") ? await publishBenchmarkAsk(accounts) : await seed(accounts);
    const phase = flags.find((f) => f.startsWith("--phase="))?.slice(8) ?? "open";
    await lifecycle(accounts, phase);
  } finally {
    if (command !== "status") rmSync(lock, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message.split("\n")[0] : "Diana command failed");
  process.exitCode = 1;
});
