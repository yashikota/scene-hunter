import { generateKeyPairSync, randomBytes } from "node:crypto";
import { defineConfig, devices, type Project } from "@playwright/test";

// e2e テスト：本物のブラウザで void dev のアプリを動かし、手元の moq-relay（scripts/e2e-relay.sh）につなぐ。
// SH_E2E=1 で起動した void dev は、Cloudflare 専用の依存（MoQ の API、R2 の署名付き URL、AI）を手元の代わりに
// 差し替える（src/server/e2e.ts）。秘密情報は使わず、サーバーの鍵は起動のたびにここで作る。

// 5173 は普段の pnpm dev が使うので、e2e は別のポートで起動する。
const PORT = Number(process.env.SH_E2E_PORT ?? 5199);
const BASE_URL = `http://localhost:${PORT}`;
const RELAY_URL = "http://localhost:4443/";

const UNUSED_SECRETS = [
  "CF_API_TOKEN",
  "CF_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
];

/** 起動のたびに作る使い捨ての鍵（Ed25519 の署名鍵と HMAC の鍵）。本番の鍵とは関係ない。 */
function e2eServerEnv(): Record<string, string> {
  // webServer を起動するのは親プロセスだけ。テストのワーカーが設定を読み直したときは作らない。
  if (process.env.TEST_WORKER_INDEX !== undefined) return {};
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url");
  const raw = publicKey.export({ format: "jwk" }).x ?? "";
  return {
    SH_E2E: "1",
    SH_E2E_RELAY_URL: RELAY_URL,
    HMAC_SECRET: randomBytes(32).toString("base64url"),
    SERVER_SIGNING_KEY: pkcs8,
    VITE_SERVER_PUBLIC_KEY: raw,
    // env.ts で必須の値。worker の起動時に確かめられるので埋めるが、e2e のモードでは使わない。
    ...Object.fromEntries(UNUSED_SECRETS.map((k) => [k, "e2e-unused"])),
  };
}

const ci = Boolean(process.env.CI);

const CHROMIUM_FAKE_CAMERA = {
  permissions: ["camera"],
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
};

const SAFARIDRIVER_PORT = 4444;

/**
 * 選べるブラウザ。SH_E2E_PROJECTS にカンマ区切りで名前を並べると、1 回の実行で同じ relay と dev サーバーを
 * 共有して、ブラウザごとに 1 つのワーカーで並べて流す（部屋が別なので互いに干渉しない。RUN_AFTER にあるものは順に流す）。省略すると chromium だけ。
 * metadata.device が android のプロジェクトでは、プレイヤーをスマホとして開く（tests/e2e/helpers.ts）。
 */
const PROJECTS: Record<string, Project> = {
  chromium: { use: { ...devices["Desktop Chrome"], ...CHROMIUM_FAKE_CAMERA } },
  chrome: { use: { ...devices["Desktop Chrome"], ...CHROMIUM_FAKE_CAMERA, channel: "chrome" } },
  msedge: { use: { ...devices["Desktop Edge"], ...CHROMIUM_FAKE_CAMERA, channel: "msedge" } },
  android: {
    use: { ...devices["Desktop Chrome"], ...CHROMIUM_FAKE_CAMERA },
    metadata: { device: "android" },
  },
  firefox: {
    use: {
      ...devices["Desktop Firefox"],
      launchOptions: {
        firefoxUserPrefs: {
          "media.navigator.streams.fake": true,
          "media.navigator.permission.disabled": true,
        },
      },
    },
  },
  // Playwright の WebKit（Safari そのものではない）
  webkit: { use: { ...devices["Desktop Safari"] } },
  // 本物の Safari.app（macOS だけ）。Playwright は Safari を動かせないので、tests/safari は page を使わず
  // safaridriver（W3C WebDriver）で操作する。前もって `sudo safaridriver --enable` が要る。
  safari: { testDir: "tests/safari", testMatch: "*.spec.ts" },
};

/**
 * 一緒に選んだときに、終わるのを待ってから始めるプロジェクト。3 コアの macOS ランナーで Safari の重いテスト（長時間の通信と
 * 3 つのタブのゲーム）と WebKit のゲームを同時に動かすと、WebKit の MoQ も HTTP もまとめて時間切れになる。
 */
const RUN_AFTER: Record<string, string[]> = { webkit: ["safari"] };

const selected = (process.env.SH_E2E_PROJECTS ?? "chromium")
  .split(",")
  .map((name) => name.trim())
  .filter(Boolean);
for (const name of selected) {
  if (!PROJECTS[name]) throw new Error(`unknown SH_E2E_PROJECTS entry: ${name}`);
}

export default defineConfig({
  testDir: "tests/e2e",
  // 1 つのテストが複数のブラウザ（GM とプレイヤー）を動かすので、同じブラウザのテストどうしは並べずに 1 つずつ流す。
  // ブラウザが違うプロジェクトどうしは別のワーカーで並べる（ファイルの中は 1 つのワーカーが順に流す）。
  workers: selected.length,
  fullyParallel: false,
  // 1 台でブラウザを並べると（特に 3 コアの macOS ランナー）1 つずつより遅くなるので、余裕を持たせる
  timeout: selected.length > 1 ? 300_000 : 240_000,
  expect: { timeout: selected.length > 1 ? 30_000 : 15_000 },
  retries: ci ? 1 : 0,
  // CI では 2 回目に通った（不安定な）テストも失敗にする。retries は記録を残すために使う
  failOnFlakyTests: ci,
  forbidOnly: ci,
  reporter: ci ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: BASE_URL,
    locale: "ja-JP",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: selected.map((name) => ({
    name,
    ...PROJECTS[name],
    dependencies: (RUN_AFTER[name] ?? []).filter((d) => selected.includes(d)),
  })),
  webServer: [
    {
      command: "node scripts/e2e-relay.ts",
      url: `${RELAY_URL}certificate.sha256`,
      // 初回は moq-relay を落とすので長めに待つ
      timeout: 120_000,
      // 4443 番で別の何か（設定や版の違う relay）が動いていたら、使い回さずに起動の失敗で知らせる
      reuseExistingServer: false,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      command: `pnpm dev --port ${PORT} --strictPort`,
      url: `${BASE_URL}/api/health`,
      timeout: 120_000,
      // 手元で別に動かしている dev サーバー（SH_E2E なし）を使ってしまわないよう、使い回さない。
      reuseExistingServer: false,
      env: e2eServerEnv(),
      stdout: "pipe",
      stderr: "pipe",
    },
    ...(selected.includes("safari")
      ? [
          {
            command: `safaridriver --port ${SAFARIDRIVER_PORT}`,
            url: `http://localhost:${SAFARIDRIVER_PORT}/status`,
            timeout: 30_000,
            reuseExistingServer: false,
          },
        ]
      : []),
  ],
});
