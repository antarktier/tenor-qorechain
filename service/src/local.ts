import { api } from "./api";
import { collect } from "./collector";
import { config } from "./config";
import { sqliteStore } from "./sqlite";

/** Local API runner (Bun + SQLite) for the devnet and e2e tests. */
const cfg = config(process.env as Record<string, string>);
const store = sqliteStore(process.env.TENOR_SQLITE ?? ":memory:");
const handler = api(store, cfg);
const port = Number(process.env.TENOR_API_PORT ?? 8788);
let busy = false;
const tick = async () => {
  if (busy) return;
  busy = true;
  try {
    await collect(store, cfg);
  } catch (error) {
    console.error("indexer:", error instanceof Error ? error.message : error);
  } finally {
    busy = false;
  }
};
await tick();
setInterval(tick, Number(process.env.TENOR_INDEX_MS ?? 1000));
Bun.serve({ port, hostname: "127.0.0.1", fetch: handler });
console.log(`Tenor API (${cfg.network}) on http://127.0.0.1:${port}`);
