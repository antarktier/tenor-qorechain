import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { selectDeployments } from "./config";
import type { Deployment } from "./types";

const diana: Deployment = {
  network: "diana",
  rpc: "https://evm-testnet.qore.host",
  chainId: 9800,
  tenor: "0x0000000000000000000000000000000000000001",
  deployBlock: 1,
  tokens: [],
  version: 2,
};
const files: Deployment[] = [
  diana,
  { ...diana, version: 1 },
  { ...diana, network: "local", rpc: "http://127.0.0.1:8545" },
];

afterEach(() => vi.unstubAllEnvs());

describe("deployment availability", () => {
  it("offers only Diana deployments in production on both public and loopback origins", () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("MODE", "production");
    for (const origin of ["https://tenor.antarktier.com", "http://127.0.0.1:5173"]) {
      expect(selectDeployments(files, origin).map(({ network }) => network)).toEqual([
        "diana",
        "diana",
      ]);
    }
  });

  it.each([
    ["development", true],
    ["e2e", false],
  ] as const)("offers local devnet on loopback in %s", (mode, dev) => {
    vi.stubEnv("DEV", dev);
    vi.stubEnv("MODE", mode);
    expect(selectDeployments(files, "http://localhost:5173")[0].network).toBe("local");
    expect(
      selectDeployments(files, "https://tenor.antarktier.com").every((d) => d.network === "diana"),
    ).toBe(true);
  });
});
