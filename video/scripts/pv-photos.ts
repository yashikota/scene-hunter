// PV（src/Pv.tsx）のスマホ画面に入れる写真を、部屋の絵から切り出して public/pv-samples/*.jpg に書き出す。
// そのあと SH_SAMPLES=video/public/pv-samples SH_SAMPLE_SET=room SH_CLIP_DIR=ja-room SH_LOCALES=ja で
// scripts/capture-clips.ts を回すと、写真・ヒント・名前・点数が PV の部屋の話とそろった画面が撮れる。
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { renderStill, selectComposition } from "@remotion/renderer";
import { PV_PHOTOS, type PvPhotoName } from "../src/pvScript.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "..", "public", "pv-samples");
const browserExecutable = process.env.REMOTION_CHROME ?? null;

mkdirSync(OUT, { recursive: true });
const serveUrl = await bundle({ entryPoint: join(HERE, "..", "src", "index.ts") });
const names = Object.keys(PV_PHOTOS).filter((n): n is PvPhotoName => n in PV_PHOTOS);
for (const name of names) {
  const inputProps = { name };
  const composition = await selectComposition({
    serveUrl,
    id: "pv-photo",
    inputProps,
    browserExecutable,
  });
  await renderStill({
    composition,
    serveUrl,
    inputProps,
    output: join(OUT, `${name}.jpg`),
    imageFormat: "jpeg",
    jpegQuality: 92,
    browserExecutable,
  });
  console.log(name);
}
