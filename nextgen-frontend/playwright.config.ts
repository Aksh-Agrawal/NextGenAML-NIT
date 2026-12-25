import { randomUUID } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

const PORT = 8099;
// Made up for each run. The server and the tests both read them from here.
process.env.SEED_BANKADMIN_PASSWORD ??= randomUUID();
process.env.SEED_AKSH_PASSWORD ??= randomUUID();

// Run `npm run build` first: the tests use the built pages, served by the API as in production.
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: true,
  workers: 3,
  use: { ...devices["Desktop Chrome"], channel: "chrome", baseURL: `http://127.0.0.1:${PORT}`, screenshot: "only-on-failure",
    launchOptions: { args: ["--use-fake-device-for-media-stream"] } },
  webServer: {
    command: `"${process.platform === "win32" ? "../.venv/Scripts/python" : "../.venv/bin/python"}" e2e/server.py ${PORT}`,
    url: `http://127.0.0.1:${PORT}/api/health`,
    timeout: 120_000,
  },
});
