import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// 本物の Safari の e2e（macOS だけ）。サーバー（手元の moq-relay と SH_E2E の void dev）は普段の e2e と同じものを使い、
// Safari は safaridriver（W3C WebDriver）で動かす。Playwright が Safari そのものを動かせないため、
// テストは Playwright の page を使わず tests/safari/webdriver.ts を通す。
// 前もって `sudo safaridriver --enable` が要る（Safari の「リモートオートメーションを許可」と同じ）。
const SAFARIDRIVER_PORT = 4444;

export default defineConfig({
  ...base,
  testDir: "tests/safari",
  testMatch: "*.spec.ts",
  projects: [{ name: "safari" }],
  webServer: [
    ...(Array.isArray(base.webServer) ? base.webServer : base.webServer ? [base.webServer] : []),
    {
      command: `safaridriver --port ${SAFARIDRIVER_PORT}`,
      url: `http://localhost:${SAFARIDRIVER_PORT}/status`,
      timeout: 30_000,
      reuseExistingServer: false,
    },
  ],
});
