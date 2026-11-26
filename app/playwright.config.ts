import { defineConfig } from "@playwright/test";

// LOCAL DEVNET ONLY: Anvil + MockQorePQC (test signatures, not ML-DSA-87) + Tenor.
const rpcPort = process.env.TENOR_E2E_RPC_PORT ?? "39545";
const appPort = process.env.TENOR_E2E_APP_PORT ?? "35974";

export default defineConfig({
  testDir: "./e2e",
  timeout: 240_000,
  expect: { timeout: 20_000 },
  workers: 1,
  projects: [
    { name: "desktop" },
    { name: "mobile", use: { viewport: { width: 390, height: 844 } } },
  ],
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${appPort}`, viewport: { width: 1440, height: 900 } },
  webServer: [
    {
      command: "bun scripts/devnet.ts",
      cwd: "..",
      wait: { stdout: /Test chain ready/ },
      timeout: 180_000,
      env: { ANVIL_PORT: rpcPort, TENOR_LOCAL_DEPLOYMENT: "deployments/local.json" },
      gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
    },
    {
      command: `until test -f ../deployments/local.json && cast block-number --rpc-url http://127.0.0.1:${rpcPort} >/dev/null 2>&1; do sleep 1; done; vp build --mode e2e --outDir dist-e2e && vp preview --outDir dist-e2e --host 127.0.0.1 --port ${appPort} --strictPort`,
      url: `http://127.0.0.1:${appPort}`,
      timeout: 120_000,
    },
  ],
});
