import {
  createPublicClient,
  defineChain,
  erc20Abi,
  http,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { tenorAbi } from "./tenor-abi";
import type { Deployment, Series, SeriesParams, SeriesState } from "./types";

export function chainOf(d: Deployment) {
  return defineChain({
    id: d.chainId,
    name: d.network === "diana" ? "QoreChain Diana" : "Local devnet",
    nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
    rpcUrls: { default: { http: [d.rpc] } },
    blockExplorers: d.explorer
      ? { default: { name: "QoreChain Explorer", url: d.explorer } }
      : undefined,
  });
}

export function publicClient(d: Deployment): PublicClient {
  return createPublicClient({
    chain: chainOf(d),
    transport: http(d.rpc, { batch: { wait: 8 }, retryCount: 2 }),
  }) as PublicClient;
}

const keyStatusAbi = parseAbi([
  "function pqcKeyStatus(address account) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)",
]);
export const PQC_KEY_STATUS: Address = "0x0000000000000000000000000000000000000a02";

export interface KeyStatus {
  registered: boolean;
  algorithmId: number;
  pubkey: Hex;
  possessionProven: boolean;
}

export async function keyStatus(client: PublicClient, account: Address): Promise<KeyStatus> {
  const [registered, algorithmId, pubkey, possessionProven] = await client.readContract({
    address: PQC_KEY_STATUS,
    abi: keyStatusAbi,
    functionName: "pqcKeyStatus",
    args: [account],
  });
  return { registered, algorithmId, pubkey, possessionProven };
}

export async function listSeries(client: PublicClient, d: Deployment): Promise<Series[]> {
  const address = d.tenor;
  const count = await client.readContract({ address, abi: tenorAbi, functionName: "seriesCount" });
  const rows: Series[] = [];
  for (let offset = 0n; offset < count; offset += 50n) {
    const limit = count - offset < 50n ? count - offset : 50n;
    const ids =
      d.version === 2 || d.network === "local"
        ? await client.readContract({
            address,
            abi: tenorAbi,
            functionName: "seriesPage",
            args: [offset, limit],
          })
        : await Promise.all(
            Array.from({ length: Number(limit) }, (_, i) =>
              client.readContract({
                address,
                abi: tenorAbi,
                functionName: "seriesAt",
                args: [offset + BigInt(i)],
              }),
            ),
          );
    rows.push(...(await Promise.all(ids.map((id) => readSeries(client, address, id)))));
  }
  return rows;
}

export async function readSeries(client: PublicClient, tenor: Address, id: Hex): Promise<Series> {
  const [params, state] = await Promise.all([
    client.readContract({
      address: tenor,
      abi: tenorAbi,
      functionName: "seriesParams",
      args: [id],
    }),
    client.readContract({ address: tenor, abi: tenorAbi, functionName: "seriesState", args: [id] }),
  ]);
  return { id, params: params as unknown as SeriesParams, state: state as unknown as SeriesState };
}

export interface TokenBalances {
  wallet: bigint;
  allowance: bigint;
  free: bigint;
}

export async function tokenBalances(
  client: PublicClient,
  tenor: Address,
  token: Address,
  account: Address,
): Promise<TokenBalances> {
  const [wallet, allowance, free] = await Promise.all([
    client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [account],
    }),
    client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: "allowance",
      args: [account, tenor],
    }),
    client.readContract({
      address: tenor,
      abi: tenorAbi,
      functionName: "balanceOfToken",
      args: [account, token],
    }),
  ]);
  return { wallet, allowance, free };
}

export interface Holding {
  seriesId: Hex;
  long: bigint;
  short: bigint;
}

export async function holdings(
  client: PublicClient,
  tenor: Address,
  account: Address,
  series: Series[],
): Promise<Holding[]> {
  const rows = await Promise.all(
    series.map(async (s) => {
      const [long, short] = await Promise.all([
        client.readContract({
          address: tenor,
          abi: tenorAbi,
          functionName: "longOf",
          args: [s.id, account],
        }),
        client.readContract({
          address: tenor,
          abi: tenorAbi,
          functionName: "shortOf",
          args: [s.id, account],
        }),
      ]);
      return { seriesId: s.id, long, short };
    }),
  );
  return rows.filter((r) => r.long > 0n || r.short > 0n);
}

export async function orderStatus(client: PublicClient, tenor: Address, hash: Hex) {
  const [filled, cancelled] = await Promise.all([
    client.readContract({ address: tenor, abi: tenorAbi, functionName: "filled", args: [hash] }),
    client.readContract({
      address: tenor,
      abi: tenorAbi,
      functionName: "cancelledOrder",
      args: [hash],
    }),
  ]);
  return { filled, cancelled };
}

export const minNonce = (client: PublicClient, tenor: Address, account: Address) =>
  client.readContract({ address: tenor, abi: tenorAbi, functionName: "minNonce", args: [account] });
