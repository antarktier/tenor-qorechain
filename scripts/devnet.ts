import { startLocal } from "./local-chain";

// Automated tests only. Anvil uses mock PQC precompiles.
const path = process.env.TENOR_LOCAL_DEPLOYMENT ?? "deployments/local.json";
const chain = await startLocal({ port: Number(process.env.ANVIL_PORT ?? 8545), path });
console.log(`Test chain ready on ${chain.rpc} (${path})`);
await new Promise<void>((resolve) => {
  const stop = () => {
    chain.stop();
    resolve();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
});
