import { startLocal } from "./local-chain";

/** LOCAL DEVNET: Anvil + mock PQC precompiles + Tenor + demo tokens + Tenor API on loopback. */
const path = process.env.TENOR_LOCAL_DEPLOYMENT ?? "deployments/local.json";
const chain = await startLocal({ port: Number(process.env.ANVIL_PORT ?? 8545), path });
const apiPort = process.env.TENOR_API_PORT ?? "8788";
const service = Bun.spawn(["bun", "service/src/local.ts"], {
  stdout: "inherit",
  stderr: "inherit",
  env: {
    ...process.env,
    TENOR_NETWORK: "local",
    TENOR_RPC_URL: chain.rpc,
    TENOR_CONTRACT: chain.deployment.tenor,
    TENOR_DEPLOY_BLOCK: String(chain.deployment.deployBlock),
    TENOR_TOKENS: JSON.stringify(chain.deployment.tokens),
    TENOR_EXPLORER: "",
    TENOR_API_PORT: apiPort,
    TENOR_CORS_ORIGINS: "http://127.0.0.1:5173,http://localhost:5173",
  },
});
console.log(
  `LOCAL DEVNET rpc=${chain.rpc} tenor=${chain.deployment.tenor} api=http://127.0.0.1:${apiPort} (${path})`,
);
const stop = () => {
  service.kill();
  chain.stop();
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
process.exitCode = await service.exited;
chain.stop();
