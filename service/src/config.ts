import { z } from "zod";

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const schema = z.object({
  TENOR_NETWORK: z.enum(["diana", "local"]).default("diana"),
  TENOR_RPC_URL: z.string().url().default("https://evm-testnet.qore.host"),
  TENOR_CONTRACT: address,
  TENOR_DEPLOY_BLOCK: z.coerce.number().int().nonnegative().default(0),
  TENOR_CHAIN_ID: z.coerce.number().int().default(9800),
  TENOR_CORS_ORIGINS: z.string().default("https://tenor.antarktier.com"),
  TENOR_BLOCKS_PER_TICK: z.coerce.number().int().positive().max(10_000).default(2_000),
  TENOR_TOKENS: z.string().default("[]"),
  TENOR_EXPLORER: z.string().default("https://explore.qore.network"),
});

export interface TokenInfo {
  address: string;
  symbol: string;
  decimals: number;
}

export type Config = ReturnType<typeof config>;

export function config(env: Record<string, string | undefined>) {
  const parsed = schema.parse(env);
  const tokens = z
    .array(
      z.object({
        address,
        symbol: z.string().min(1).max(12),
        decimals: z.number().int().min(0).max(36),
      }),
    )
    .parse(JSON.parse(parsed.TENOR_TOKENS));
  return {
    network: parsed.TENOR_NETWORK,
    rpc: parsed.TENOR_RPC_URL,
    tenor: parsed.TENOR_CONTRACT.toLowerCase() as `0x${string}`,
    deployBlock: parsed.TENOR_DEPLOY_BLOCK,
    chainId: parsed.TENOR_CHAIN_ID,
    corsOrigins: parsed.TENOR_CORS_ORIGINS.split(",")
      .map((o) => o.trim())
      .filter(Boolean),
    blocksPerTick: parsed.TENOR_BLOCKS_PER_TICK,
    tokens: tokens as TokenInfo[],
    explorer: parsed.TENOR_EXPLORER,
  };
}
