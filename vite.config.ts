import { existsSync } from "node:fs";
import { defineConfig } from "vite-plus";

export default defineConfig({
  fmt: {
    ignorePatterns: [
      "**/dist/**",
      "**/fixtures/**",
      "contracts/**",
      "keys/**",
      "packages/core/src/abi.ts",
    ],
  },
  lint: {
    options: { typeAware: true, typeCheck: true },
    ignorePatterns: ["**/fixtures/**", "keys/**", "**/dist/**", "packages/core/src/abi.ts"],
  },
  test: {
    projects: [
      ...(existsSync("./app/vite.config.ts") ? ["./app/vite.config.ts"] : []),
      { test: { name: "core", include: ["packages/core/test/**/*.test.ts"] } },
      {
        test: {
          name: "service",
          include: ["service/test/**/*.test.ts", "scripts/**/*.test.ts"],
          testTimeout: 120_000,
        },
      },
    ],
  },
});
