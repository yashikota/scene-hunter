// 紹介動画に入れるスマホ画面の動きを、言語ごとに短い動画として撮る。
// 本物の画面（src/client/dev/ScreenGallery.tsx の ?sample）を Chromium で開き、
// DevTools の画面キャスト（Page.startScreencast）で出てくる動きやタイマーごと撮って、
// video/public/clips/{言語}/{画面}.mp4（30fps）に書き出す。
//
// 1. python3 scripts/lp-screens/sample_photos.py   （はめ込む風景を作る）
// 2. SH_CLIENT_ONLY=1 pnpm dev                       （画面だけの dev サーバー）
// 3. node video/scripts/capture-clips.ts             （SH_LOCALES=ja,en で言語をしぼれる）
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { CLIPS, type Clip } from "../src/clips.ts";
import { LOCALES as ALL_LOCALES } from "../src/locales.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
// SH_SAMPLES で写真の置き場所を、SH_SAMPLE_SET=room で PV 用の見本（ScreenGallery の set=room）を、
// SH_CLIP_DIR で書き出す先（public/clips/{SH_CLIP_DIR}、既定は言語名）を変えられる（scripts/pv-photos.ts）。
const SAMPLES = process.env.SH_SAMPLES ?? join(ROOT, "scripts", "lp-screens", "samples");
const SAMPLE_SET = process.env.SH_SAMPLE_SET ?? "";
const CLIP_DIR = process.env.SH_CLIP_DIR ?? "";
const PUBLIC = join(HERE, "..", "public");
const BASE_URL = process.env.SH_BASE_URL ?? "http://localhost:5173";
const LOCALES: readonly string[] = process.env.SH_LOCALES?.split(",") ?? ALL_LOCALES;
const VIEWPORT = { width: 390, height: 844 };
const FPS = 30;

if (!existsSync(join(SAMPLES, "camera.jpg"))) {
  console.error("先に python3 scripts/lp-screens/sample_photos.py を実行してください");
  process.exit(1);
}

// 動画の背景などに使う風景も public/ に置く（PV 用の見本のときは要らない）
if (SAMPLE_SET === "") {
  mkdirSync(join(PUBLIC, "samples"), { recursive: true });
  for (const name of ["topic", "camera", "p1", "p6"]) {
    copyFileSync(join(SAMPLES, `${name}.jpg`), join(PUBLIC, "samples", `${name}.jpg`));
  }
}
copyFileSync(join(ROOT, "public", "camera.webp"), join(PUBLIC, "camera.webp"));

const camera = join(SAMPLES, "camera.y4m");
// prettier-ignore
execFileSync("ffmpeg", [
  "-y", "-loglevel", "error", "-loop", "1", "-i", join(SAMPLES, "camera.jpg"),
  "-t", "1", "-r", "5", "-pix_fmt", "yuv420p", camera,
]);

const browser = await chromium.launch({
  executablePath: process.env.SH_CHROMIUM,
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
await context.route("**/__sample/*", (route) => {
  const name = new URL(route.request().url()).pathname.split("/").pop() ?? "";
  void route.fulfill({ contentType: "image/jpeg", body: readFileSync(join(SAMPLES, name)) });
});

for (const locale of LOCALES) {
  const dir = join(PUBLIC, "clips", CLIP_DIR || locale);
  mkdirSync(dir, { recursive: true });
  for (const clip of CLIPS) {
    const out = join(dir, `${clip.id}.mp4`);
    await record(locale, clip, out);
    console.log(locale, clip.id);
  }
}
await browser.close();

/** 1 画面を開いて clip.seconds 秒撮る。画面が描かれた時から撮るので、出てくる動きも入る。 */
async function record(locale: string, clip: Clip, out: string): Promise<void> {
  const page = await context.newPage();
  page.on("pageerror", (e) => console.error("pageerror:", e.message));
  const set = SAMPLE_SET ? `&set=${SAMPLE_SET}` : "";
  const url = `${BASE_URL}/__screens?screen=${clip.screen}&lang=${locale}&sample${set}`;
  // 1 回目でモジュールとフォントと写真を温めておく
  await page.goto(url);
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);

  const cdp = await context.newCDPSession(page);
  const frames: { data: Uint8Array; t: number }[] = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    frames.push({ data: Buffer.from(data, "base64"), t: metadata.timestamp ?? Date.now() / 1000 });
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 92,
    maxWidth: VIEWPORT.width * 2,
    maxHeight: VIEWPORT.height * 2,
  });
  await page.reload({ waitUntil: "commit" });
  // React が画面を描いた瞬間を始まりにする（画面キャストの時刻と同じ壁時計の秒）
  await page.waitForFunction(
    () => (document.querySelector("#root")?.childElementCount ?? 0) > 0,
    null,
    {
      polling: "raf",
    },
  );
  const start = Date.now() / 1000 + (clip.skip ?? 0);
  await page.waitForTimeout(((clip.skip ?? 0) + clip.seconds) * 1000);
  await cdp.send("Page.stopScreencast");
  await page.close();

  // 間隔のばらばらなフレームを、concat の duration で 30fps の動画にする
  const tmp = `${out}.frames`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp);
  const list: string[] = [];
  const usable = frames.filter((f) => f.t >= start - 0.05);
  const shots = usable.length ? usable : frames.slice(-1);
  shots.forEach((f, i) => {
    const file = join(tmp, `${String(i).padStart(5, "0")}.jpg`);
    writeFileSync(file, f.data);
    const next = shots[i + 1]?.t ?? start + clip.seconds;
    const from = i === 0 ? start : f.t;
    list.push(`file '${file}'`, `duration ${Math.max(next - from, 1 / FPS).toFixed(4)}`);
  });
  list.push(`file '${join(tmp, `${String(shots.length - 1).padStart(5, "0")}.jpg`)}'`);
  writeFileSync(join(tmp, "list.txt"), list.join("\n"));
  // prettier-ignore
  execFileSync("ffmpeg", [
    "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(tmp, "list.txt"),
    "-vf", `fps=${FPS},scale=780:1688:flags=lanczos,format=yuv420p`,
    "-c:v", "libx264", "-crf", "16", "-preset", "medium", "-t", String(clip.seconds), out,
  ]);
  rmSync(tmp, { recursive: true, force: true });
}
