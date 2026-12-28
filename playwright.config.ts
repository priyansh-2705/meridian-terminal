import { defineConfig } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
const dir = mkdtempSync(path.join(tmpdir(), "meridian-browser-"));
export default defineConfig({
  testDir: "./tests/browser",
  workers: 1,
  fullyParallel: false,
  timeout: 60000,
  use: {
    baseURL: "http://127.0.0.1:3100",
    channel: process.env.PW_CHANNEL || "chrome",
    viewport: { width: 1440, height: 960 },
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node scripts/start.mjs --production",
    url: "http://127.0.0.1:3100/api/health",
    reuseExistingServer: false,
    timeout: 90000,
    env: {
      PORT: "3100",
      MERIDIAN_DAILY_SCAN: "0",
      API_PORT: "8111",
      DATABASE_URL:
        "sqlite:///" + path.join(dir, "test.db").replaceAll("\\", "/"),
      UPSTOX_ANALYTICS_TOKEN: "",
      PYTHON_DOTENV_DISABLED: "1",
      GEMINI_API_KEY: "",
      GROQ_API_KEY: "",
      OPENAI_API_KEY: "",
      NEWS_FEED_URL: "",
      KITE_ACCESS_TOKEN: "",
      GROWW_ACCESS_TOKEN: "",
      GROWW_API_KEY: "",
      GROWW_API_SECRET: "",
      TERMINAL_API_TOKEN: "",
    },
  },
});
