import { statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { LP_SHOTS } from "../../src/client/screens/lpShots";
import { LOCALES } from "../../src/shared/locales";

// LP の実際の画面（scripts/lp-screens/capture.ts で撮る）。描かれる前に撮った無地の画像は
// 2 KB ほどしかなく、本物の画面は 20 KB を超えるので、大きさで見分ける。
const MIN_BYTES = 8 * 1024;
const DIR = join(import.meta.dirname, "..", "..", "public", "lp", "screens");

describe("LP の実際の画面", () => {
  for (const locale of LOCALES) {
    for (const { id } of LP_SHOTS) {
      it(`${locale}/${id}.webp が無地でない`, () => {
        expect(statSync(join(DIR, locale, `${id}.webp`)).size).toBeGreaterThan(MIN_BYTES);
      });
    }
  }
});
