import { existsSync } from "node:fs";
import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    ignorePatterns: [
      "**/dist/**",
      "**/test-results/**",
      "**/playwright-report/**",
      "**/fixtures/**",
      "contracts/**",
      "keys/**",
      "packages/core/src/abi.ts",
    ],
  },
  lint: {
    options: { typeAware: true, typeCheck: true },
    ignorePatterns: [
      "**/fixtures/**",
      "keys/**",
      "**/dist/**",
      "**/test-results/**",
      "**/playwright-report/**",
      "packages/core/src/abi.ts",
    ],
  },
  test: {
    projects: [
      ...(existsSync("./app/vite.config.ts") ? ["./app/vite.config.ts"] : []),
      { test: { name: "core", include: ["packages/core/test/**/*.test.ts"] } },
    ],
  },
});
