import { readFileSync, writeFileSync } from "node:fs";

const { abi } = JSON.parse(readFileSync("contracts/out/Tenor.sol/Tenor.json", "utf8"));
writeFileSync(
  "packages/core/src/abi.ts",
  `// Generated from contracts/out/Tenor.sol/Tenor.json by \`bun run abi\`. Do not edit.\nexport const tenorAbi = ${JSON.stringify(abi, null, 2)} as const;\n`,
);
