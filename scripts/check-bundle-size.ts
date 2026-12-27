// ビルドした画面（dist/client）の JS と CSS の大きさ（gzip 後）を測り、予算を超えたら失敗にする。
// CI の Build の後に動かす（pnpm build の後で node scripts/check-bundle-size.ts）。
// 予算は測った値に 1 割ほどの余裕を足して置く。意図して大きくしたときは、ここの数字を上げる。
// 2026-12-04 の実測：JS 合計 409.0 KB、最大の JS 148.7 KB（r.$code）、CSS 6.0 KB（BudouX から linkedom を外した後）
// 2026-12-26 の実測：JS 合計 605.7 KB、最大の JS 272.2 KB（r.$code）、CSS 6.6 KB（@moq/net を 0.4.8 から 0.22.3 に上げた後。
// 上げる前は合計 421.6 KB、最大 140.9 KB。増えた分は部屋の画面だけで読む）
import { readdirSync, readFileSync, statSync, appendFileSync } from "node:fs";
import { join, relative } from "node:path";
import { gzipSync } from "node:zlib";

const ROOT = "dist/client";
const KB = 1024;
const BUDGET = {
  /** 画面の JS の合計 */
  totalJs: 665 * KB,
  /** いちばん大きい JS 1 本 */
  largestJs: 300 * KB,
  /** CSS の合計 */
  totalCss: 7 * KB,
};

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const files = walk(ROOT)
  .filter((p) => /\.(m?js|css)$/.test(p))
  .map((p) => ({ path: relative(ROOT, p), gzip: gzipSync(readFileSync(p), { level: 9 }).length }))
  .toSorted((a, b) => b.gzip - a.gzip);
if (files.length === 0) throw new Error(`no JS/CSS found under ${ROOT}; run the build first`);

const js = files.filter((f) => !f.path.endsWith(".css"));
const css = files.filter((f) => f.path.endsWith(".css"));
const sum = (xs: readonly { gzip: number }[]) => xs.reduce((n, f) => n + f.gzip, 0);
const actual: Record<keyof typeof BUDGET, number> = {
  totalJs: sum(js),
  largestJs: js[0]?.gzip ?? 0,
  totalCss: sum(css),
};

const kb = (n: number) => `${(n / KB).toFixed(1)} KB`;
const KEYS = [
  "totalJs",
  "largestJs",
  "totalCss",
] as const satisfies readonly (keyof typeof BUDGET)[];
const rows = KEYS.map((k) => ({
  k,
  actual: actual[k],
  budget: BUDGET[k],
  ok: actual[k] <= BUDGET[k],
}));
const lines = [
  "## Bundle size (gzip)",
  "",
  "| | actual | budget | |",
  "|---|---:|---:|---|",
  ...rows.map((r) => `| ${r.k} | ${kb(r.actual)} | ${kb(r.budget)} | ${r.ok ? "✅" : "❌"} |`),
  "",
  "<details><summary>files</summary>",
  "",
  ...files.slice(0, 20).map((f) => `- ${f.path}: ${kb(f.gzip)}`),
  "",
  "</details>",
];
console.log(lines.join("\n"));
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");

const over = rows.filter((r) => !r.ok);
if (over.length > 0) {
  console.error(`bundle size over budget: ${over.map((r) => r.k).join(", ")}`);
  process.exit(1);
}
