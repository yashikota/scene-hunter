// LP の「実際の画面」に載せるスクリーンショットを、11 の言語ぶん撮って public/lp/screens/{言語}/{画面}.webp に書き出す。
//
// 1. python3 scripts/lp-screens/sample_photos.py   （はめ込む風景を samples/ に作る。numpy と Pillow がいる）
// 2. SH_CLIENT_ONLY=1 pnpm dev                       （画面だけの dev サーバー。/__screens を使う）
// 3. node scripts/lp-screens/capture.ts              （SH_BASE_URL で dev サーバーの URL を変えられる）
//
// 画面は開発用の一覧（src/client/dev/ScreenGallery.tsx）を ?sample 付きで開いて撮る。
// UI は本物で、写真は /__sample/*.jpg を samples/ の画像で返し、カメラの映像は samples/camera.jpg を偽のカメラに流す。
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { LP_SHOTS } from "../../src/client/screens/lpShots.ts";
import { isLocale, LOCALES as ALL_LOCALES } from "../../src/shared/locales.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const SAMPLES = join(HERE, "samples");
const OUT = join(ROOT, "public", "lp", "screens");
const BASE_URL = process.env.SH_BASE_URL ?? "http://localhost:5173";

/** LP に並べる画面。 */
const SHOTS = LP_SHOTS.map((s) => s.id);
/** SH_LOCALES（カンマ区切り）で撮る言語を絞れる。 */
const LOCALES = process.env.SH_LOCALES?.split(",").filter(isLocale) ?? ALL_LOCALES;

/** 端末の大きさ（CSS ピクセル）と、書き出す画像の幅。 */
const VIEWPORT = { width: 390, height: 844 };
const OUT_WIDTH = 480;

if (!existsSync(join(SAMPLES, "camera.jpg"))) {
  console.error(
    "samples/ がありません。先に python3 scripts/lp-screens/sample_photos.py を実行してください",
  );
  process.exit(1);
}

// 偽のカメラに流す映像。Chromium は y4m を読める。
const camera = join(SAMPLES, "camera.y4m");
execFileSync("ffmpeg", [
  "-y",
  "-loglevel",
  "error",
  "-loop",
  "1",
  "-i",
  join(SAMPLES, "camera.jpg"),
  "-t",
  "1",
  "-r",
  "5",
  "-pix_fmt",
  "yuv420p",
  camera,
]);

const browser = await chromium.launch({
  ...(process.env.SH_CHROMIUM ? { executablePath: process.env.SH_CHROMIUM } : {}),
  args: [
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-video-capture=${camera}`,
  ],
});
const context = await browser.newContext({
  viewport: VIEWPORT,
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  permissions: ["camera"],
});
await context.route("**/__sample/*", async (route) => {
  const name = new URL(route.request().url()).pathname.split("/").pop() ?? "";
  await route.fulfill({ contentType: "image/jpeg", body: readFileSync(join(SAMPLES, name)) });
});
const page = await context.newPage();
page.on("pageerror", (e) => console.error("pageerror:", e.message));

for (const locale of LOCALES) {
  mkdirSync(join(OUT, locale), { recursive: true });
  for (const id of SHOTS) {
    const webp = await captureShot(locale, id);
    writeFileSync(join(OUT, locale, `${id}.webp`), webp);
    console.log(locale, id, `${Math.round(webp.length / 1024)} KB`);
  }
}
await browser.close();

/**
 * 1 画面を撮る。立ち上げたばかりの dev サーバーは、最初の画面を描く前に読み込み直すことがあり、
 * 無地の画像になることがある（ja の lobby-gm がそうなった）。画面が描かれるのを待ち、
 * それでも無地なら撮り直す。何度撮っても無地なら止める。
 */
async function captureShot(locale: string, id: string): Promise<Uint8Array> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.goto(`${BASE_URL}/__screens?screen=${id}&lang=${locale}&sample`);
    await page.waitForLoadState("networkidle");
    await page.waitForFunction(() => (document.querySelector("#root")?.textContent ?? "") !== "");
    await page.evaluate(() => document.fonts.ready);
    // 映像が流れ始めるのと、出てくる動きが終わるのを待つ
    await page
      .waitForFunction(
        () => [...document.querySelectorAll("video")].every((v) => v.readyState >= 2),
        null,
        {
          timeout: 5000,
        },
      )
      .catch(() => {});
    await page.waitForTimeout(id.startsWith("results") || id === "final" ? 4500 : 2000);
    const png = await page.screenshot({ type: "png" });
    const { webp, blank } = await toWebp(png);
    if (!blank) return webp;
    console.warn(locale, id, `無地だったので撮り直す（${attempt} 回目）`);
  }
  throw new Error(`${locale} ${id}: 3 回撮っても無地だった`);
}

/**
 * ブラウザの canvas で縮めて WebP にする（画像の道具を増やさないため）。
 * あわせて、ほとんど 1 色だけの画像（描かれる前に撮った無地の画面）かどうかも調べる。
 */
async function toWebp(png: {
  toString(encoding: "base64"): string;
}): Promise<{ webp: Uint8Array; blank: boolean }> {
  const helper = await context.newPage();
  const { dataUrl, blank } = await helper.evaluate(
    async ({ src, width }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = Math.round((img.height * width) / img.width);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas 2d is not available");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      // 明るさのばらつき（標準偏差）が小さければ無地とみなす。実際の画面は 40 を超える。
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let sum = 0;
      let sumSq = 0;
      for (let p = 0; p < data.length; p += 4) {
        const y = 0.299 * (data[p] ?? 0) + 0.587 * (data[p + 1] ?? 0) + 0.114 * (data[p + 2] ?? 0);
        sum += y;
        sumSq += y * y;
      }
      const n = data.length / 4;
      const sd = Math.sqrt(Math.max(0, sumSq / n - (sum / n) ** 2));
      return { dataUrl: canvas.toDataURL("image/webp", 0.82), blank: sd < 10 };
    },
    { src: `data:image/png;base64,${png.toString("base64")}`, width: OUT_WIDTH },
  );
  await helper.close();
  // data: の URL は fetch でそのまま中身のバイト列にできる
  return { webp: new Uint8Array(await (await fetch(dataUrl)).arrayBuffer()), blank };
}
