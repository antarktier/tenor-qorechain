import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test } from "vite-plus/test";
import { config } from "../src/config";
import { api } from "../src/api";
import { project } from "../src/collector";

const exec = promisify(execFile);

test("LOCAL DEVNET protocol lifecycle through contracts, indexer and HTTP API", async () => {
  const { stdout } = await exec("bun", ["service/test/integration-runner.ts"], {
    timeout: 110_000,
  });
  expect(stdout).toContain("LOCAL DEVNET integration passed");
}, 120_000);

const cfg = config({
  TENOR_CONTRACT: "0x0000000000000000000000000000000000007e40",
  TENOR_RPC_URL: "http://127.0.0.1:1",
});
const noStore = { all: async () => [], batch: async () => {} };

test("rejects malformed orders before touching the chain", async () => {
  const handler = api(noStore, cfg);
  const res = await handler(
    new Request("http://x/orders", {
      method: "POST",
      body: JSON.stringify({ order: {}, signature: "0x" }),
    }),
  );
  expect(res.status).toBe(400);
  const big = await handler(
    new Request("http://x/orders", { method: "POST", body: "x".repeat(30_000) }),
  );
  expect(big.status).toBe(413);
});

test("CORS allows only the production origin and loopback", async () => {
  const handler = api(noStore, cfg);
  const ok = await handler(
    new Request("http://x/config", { headers: { origin: "https://tenor.antarktier.com" } }),
  );
  expect(ok.headers.get("access-control-allow-origin")).toBe("https://tenor.antarktier.com");
  const evil = await handler(
    new Request("http://x/config", { headers: { origin: "https://evil.example" } }),
  );
  expect(evil.headers.get("access-control-allow-origin")).toBeNull();
  const pre = await handler(
    new Request("http://x/orders", {
      method: "OPTIONS",
      headers: { origin: "https://evil.example" },
    }),
  );
  expect(pre.status).toBe(403);
});

test("validates query parameters", async () => {
  const handler = api(noStore, cfg);
  expect((await handler(new Request("http://x/orders?seriesId=0x12"))).status).toBe(400);
  expect((await handler(new Request("http://x/orders?status=weird"))).status).toBe(400);
  expect((await handler(new Request("http://x/positions/0xnope"))).status).toBe(404);
  expect((await handler(new Request("http://x/nothing"))).status).toBe(404);
});

test("projects events into indexed columns", () => {
  expect(
    project("Exercised", {
      seriesId: "0xAB",
      holder: "0xC0",
      recipient: "0xD0",
      quantity: 2n,
      paid: 5n,
      received: 6n,
    }),
  ).toEqual(["0xab", "0xc0", "0xd0", "2", "5", "6", null]);
  expect(project("TransferSingle", { id: 255n, from: "0x01", to: "0x02", value: 1n })[0]).toBe(
    "0x" + "0".repeat(62) + "ff",
  );
});
