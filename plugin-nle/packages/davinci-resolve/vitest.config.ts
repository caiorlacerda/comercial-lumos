import path from "node:path";
import { defineConfig } from "vitest/config";

const root = __dirname;

export default defineConfig({
  resolve: {
    alias: [
      { find: "@lulu/core/ui", replacement: path.resolve(root, "../core/src/ui/index.ts") },
      { find: "@lulu/core", replacement: path.resolve(root, "../core/src/index.ts") },
    ],
  },
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
