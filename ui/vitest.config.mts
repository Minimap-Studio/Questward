import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Tests never need Supabase credentials or network access: the client factories
// are mocked, and RLS runs against an in-process Postgres (PGlite).
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  esbuild: { jsx: "automatic" },
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    restoreMocks: true,
  },
});
