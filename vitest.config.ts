import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  test: {
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://sellerpick:sellerpick@localhost:5432/sellerpick_test",
      APP_SECRET_KEY: "11".repeat(32),
    },
    globalSetup: "./tests/global-setup.ts",
    fileParallelism: false,
  },
});
