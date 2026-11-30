import { defineConfig } from "vitest/config";
import path from "node:path";

const root = path.resolve(__dirname, "../../..");

export default defineConfig({
  root,
  test: {
    globals: true,
    environment: "node",
    include: [".agent/plugins/qa-tester/tests/invariants/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": path.resolve(root, "./src"),
    },
  },
});
