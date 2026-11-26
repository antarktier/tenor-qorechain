import { getAddress } from "viem";
import type { Deployment } from "./types";

const files = import.meta.glob<Deployment>("../../../deployments/{diana,diana-v1}.json", {
  eager: true,
  import: "default",
});

const localFiles =
  import.meta.env.DEV || import.meta.env.MODE === "e2e"
    ? import.meta.glob<Deployment>("../../../deployments/local.json", {
        eager: true,
        import: "default",
      })
    : {};

export const DIANA = {
  chainId: 9800,
  rpc: "https://evm-testnet.qore.host",
  explorer: "https://explore.qore.network",
} as const;

export function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]";
  } catch {
    return false;
  }
}

export function normalizeDeployment(raw: Deployment): Deployment {
  if (!raw || typeof raw.tenor !== "string" || !Array.isArray(raw.tokens))
    throw new Error("Deployment file is missing the Tenor address or token list.");
  return {
    ...raw,
    chainId: Number(raw.chainId),
    deployBlock: Number(raw.deployBlock ?? 0),
    tenor: getAddress(raw.tenor),
    tokens: raw.tokens.map((t) => ({
      ...t,
      address: getAddress(t.address),
      decimals: Number(t.decimals),
    })),
    explorer: raw.explorer ?? (raw.network === "diana" ? DIANA.explorer : undefined),
  };
}

/** Deployments bundled at build time. Local deployments are only offered on a loopback origin. */
export function bundledDeployments(
  origin = typeof location === "undefined" ? "" : location.origin,
): Deployment[] {
  return selectDeployments([...Object.values(files), ...Object.values(localFiles)], origin);
}

export function selectDeployments(files: Deployment[], origin: string): Deployment[] {
  const local = (import.meta.env.DEV || import.meta.env.MODE === "e2e") && isLoopback(origin);
  return files
    .filter((d) => d.network === "diana" || (local && d.network === "local" && isLoopback(d.rpc)))
    .map(normalizeDeployment)
    .sort((a, b) =>
      a.network === b.network
        ? (b.version ?? 1) - (a.version ?? 1)
        : a.network === "local"
          ? -1
          : 1,
    );
}

export async function loadDeployments(): Promise<Deployment[]> {
  return bundledDeployments();
}
