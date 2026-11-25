import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname } from "node:path";
import { PQC_KEY_STATUS, PQC_VERIFY, tenorAbi } from "@tenor/core";
import { devIdentity } from "@tenor/core/devnet";
import {
  bytesToHex,
  createPublicClient,
  createTestClient,
  createWalletClient,
  defineChain,
  getAddress,
  http,
  parseAbi,
  type Address,
  type Hex,
} from "viem";

/**
 * LOCAL DEVNET: Anvil (chain 9800) with MockQorePQC etched at the QoreChain precompile addresses.
 * Clearly not Diana: the mock accepts keccak256(abi.encode(pubkey, message)) instead of ML-DSA-87.
 */
export const mockPqcAbi = parseAbi([
  "struct KeyStatus { bool registered; uint8 algorithmId; bytes pubkey; bool possessionProven; }",
  "function setKeyStatus(address account, KeyStatus status)",
]);
export const tokenAbi = parseAbi([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
  "function faucet()",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
]);

export const artifact = (name: string) =>
  JSON.parse(readFileSync(`contracts/out/${name}.sol/${name}.json`, "utf8")) as {
    abi: unknown[];
    bytecode: { object: Hex };
    deployedBytecode: { object: Hex };
  };

export async function freePort() {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject).listen(0, "127.0.0.1", () => {
      const a = server.address();
      server.close(() =>
        a && typeof a !== "string" ? resolve(a.port) : reject(new Error("No port")),
      );
    });
  });
}

export interface LocalDeployment {
  network: "local";
  chainId: number;
  rpc: string;
  tenor: Address;
  deployBlock: number;
  tokens: { address: Address; symbol: string; decimals: number }[];
  explorer: string;
}

export const localChain = (rpc: string) =>
  defineChain({
    id: 9800,
    name: "Tenor local devnet",
    nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
    rpcUrls: { default: { http: [rpc] } },
  });

export const devAccounts = [0, 1, 2, 3].map(devIdentity);

export async function startLocal(opts: { port?: number; path?: string } = {}) {
  const port = opts.port ?? (await freePort());
  const build = Bun.spawnSync(["forge", "build", "--no-lint"]);
  if (build.exitCode !== 0) throw new Error(new TextDecoder().decode(build.stderr));
  const rpc = `http://127.0.0.1:${port}`;
  const anvil = Bun.spawn(
    [
      "anvil",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--chain-id",
      "9800",
      "--silent",
      "--mnemonic",
      "test test test test test test test test test test test junk",
    ],
    { stdout: "ignore", stderr: "inherit" },
  );
  const stop = () => anvil.kill();
  try {
    const pub = createPublicClient({ transport: http(rpc) });
    for (let i = 0; ; i++) {
      if (i === 100) throw new Error("LOCAL DEVNET Anvil failed to start");
      if (
        await pub.getChainId().then(
          () => true,
          () => false,
        )
      )
        break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const test = createTestClient({ mode: "anvil", transport: http(rpc) });
    const mock = artifact("MockQorePQC").deployedBytecode.object;
    await test.setCode({ address: PQC_VERIFY, bytecode: mock });
    await test.setCode({ address: PQC_KEY_STATUS, bytecode: mock });
    const [admin] = devAccounts;
    const chain = localChain(rpc);
    const wallet = (i: number) =>
      createWalletClient({ account: devAccounts[i].account, transport: http(rpc), chain });
    for (const a of devAccounts) {
      const hash = await wallet(0).writeContract({
        address: PQC_KEY_STATUS,
        abi: mockPqcAbi,
        functionName: "setKeyStatus",
        args: [
          a.address,
          {
            registered: true,
            algorithmId: 1,
            pubkey: bytesToHex(a.pq.publicKey),
            possessionProven: true,
          },
        ],
      });
      await pub.waitForTransactionReceipt({ hash });
    }
    const deploy = async (name: string, abi: unknown[], args: unknown[]) => {
      const hash = await wallet(0).deployContract({
        abi: abi as never,
        bytecode: artifact(name).bytecode.object,
        args: args as never,
      });
      const r = await pub.waitForTransactionReceipt({ hash });
      return { address: getAddress(r.contractAddress!), block: Number(r.blockNumber) };
    };
    const tokenArt = artifact("TenorDemoToken");
    const weth = await deploy("TenorDemoToken", tokenArt.abi, [
      "Tenor Wrapped Ether",
      "tWETH",
      18,
      10n ** 19n,
    ]);
    const usdc = await deploy("TenorDemoToken", tokenArt.abi, [
      "Tenor USD Coin",
      "tUSDC",
      6,
      50_000n * 10n ** 6n,
    ]);
    const tenor = await deploy("Tenor", tenorAbi as unknown as unknown[], [
      admin.address,
      [weth.address, usdc.address],
    ]);
    const deployment: LocalDeployment = {
      network: "local",
      chainId: 9800,
      rpc,
      tenor: tenor.address,
      deployBlock: tenor.block,
      tokens: [
        { address: weth.address, symbol: "tWETH", decimals: 18 },
        { address: usdc.address, symbol: "tUSDC", decimals: 6 },
      ],
      explorer: "",
    };
    if (opts.path) {
      mkdirSync(dirname(opts.path), { recursive: true });
      writeFileSync(opts.path, JSON.stringify(deployment, null, 2) + "\n");
    }
    return { rpc, deployment, pub, wallet, test, stop };
  } catch (error) {
    stop();
    throw error;
  }
}
