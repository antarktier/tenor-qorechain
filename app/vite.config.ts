import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, lazyPlugins } from "vite-plus";

export default defineConfig({
  fmt: {
    singleQuote: true,
    semi: false,
    printWidth: 140,
    ignorePatterns: ["dist/**", "node_modules/**", "playwright-report/**", "test-results/**"],
  },
  lint: {
    ignorePatterns: ["dist/**", "node_modules/**", "playwright-report/**", "test-results/**"],
    jsPlugins: [{ name: "vite-plus", specifier: "vite-plus/oxlint-plugin" }],
    rules: { "vite-plus/prefer-vite-plus-imports": "error" },
    options: { typeAware: true, typeCheck: true },
  },
  plugins: lazyPlugins(() => [react(), tailwindcss()]),
  resolve: {
    alias: {
      "@tenor/core": fileURLToPath(new URL("../packages/core/src/index.ts", import.meta.url)),
    },
  },
  clearScreen: false,
  build: {
    target: "es2022",
    sourcemap: false,
    rolldownOptions: {
      onwarn(warning, warn) {
        if (warning.code === "MODULE_LEVEL_DIRECTIVE" && warning.id?.includes("/@base-ui/")) return;
        warn(warning);
      },
      output: {
        codeSplitting: {
          groups: [
            { name: "evm", test: /\/viem\// },
            { name: "qoresign", test: /\/(@qorechain|@noble)\// },
          ],
        },
      },
    },
  },
  test: {
    name: "app",
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test/setup.ts"],
    css: false,
  },
});
