import { existsSync } from "node:fs";
import { publicClient } from "../app/src/chain/client";
import { readRecords } from "../app/src/chain/records";
import type { Deployment } from "../app/src/chain/types";

const snapshots = [];
for (const file of ["deployments/diana.json", "deployments/diana-v1.json"]) {
  if (!existsSync(file)) continue;
  const d = (await Bun.file(file).json()) as Deployment;
  const client = publicClient(d);
  const through = (await client.getBlockNumber()) - 12n;
  const records = await readRecords(client, d, BigInt(d.deployBlock), through);
  snapshots.push({ contract: d.tenor, through, records });
  console.log(`Indexed ${records.length} events for ${d.tenor} through block ${through}`);
}
await Bun.write(
  "app/src/chain/snapshot.json",
  JSON.stringify(
    snapshots,
    (_, value) => (typeof value === "bigint" ? value.toString() : value),
    2,
  ) + "\n",
);
