import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url))
    }
  },
  test: {
    include: ["tests/unit/**/*.test.ts", "mobile/src/features/**/*.test.tsx", "mobile/src/components/**/*.test.tsx", "mobile/src/audio/**/*.test.ts"]
  }
});
