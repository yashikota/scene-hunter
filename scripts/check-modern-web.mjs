// Modern Web Guidance（https://developer.chrome.com/docs/modern-web-guidance）の legacy-scan の結果を読み、
// 古い書き方が見つかったら失敗にする。legacy-scan は見つけても exit 0 を返すので、ここで判定する。
// 使い方：pnpm lint:web（legacy-scan --json の出力を標準入力で受ける）
//
// legacy-scan は機械的な検出なので、誤検出もある。各 finding の Keep when / Drop when を読んで、
// 直す必要が無いと判断したものだけ scripts/modern-web-allow.json に理由つきで足す。
// 足したものが見つからなくなったら（直した、消した）、その行も消す（古い許可が残らないように失敗にする）。
import { readFileSync } from "node:fs";

const ALLOW_FILE = new URL("./modern-web-allow.json", import.meta.url);
const inCi = Boolean(process.env.GITHUB_ACTIONS);

/** @type {{ guide: string; file: string; reason: string }[]} */
const allow = JSON.parse(readFileSync(ALLOW_FILE, "utf8"));
for (const a of allow) {
  if (!a.guide || !a.file || !a.reason?.trim()) {
    console.error(
      `modern-web-allow.json の項目には guide、file、reason が要る: ${JSON.stringify(a)}`,
    );
    process.exit(1);
  }
}

const input = readFileSync(0, "utf8");
let report;
try {
  report = JSON.parse(input);
} catch {
  console.error("legacy-scan の出力を JSON として読めなかった:\n" + input.slice(0, 2000));
  process.exit(1);
}
if (!Array.isArray(report?.guides)) {
  console.error("legacy-scan の出力の形が想定と違う（guides が無い）:\n" + input.slice(0, 2000));
  process.exit(1);
}

const used = new Set();
const errors = [];
for (const guide of report.guides) {
  for (const rule of guide.rules ?? []) {
    for (const f of rule.findings ?? []) {
      const hit = allow.findIndex((a) => a.guide === guide.guideId && a.file === f.file);
      if (hit !== -1) {
        used.add(hit);
        continue;
      }
      errors.push({ guide: guide.guideId, rule, finding: f });
    }
  }
}

for (const { guide, rule, finding } of errors) {
  const where = `${finding.file}:${finding.line}`;
  if (inCi) {
    console.log(
      `::error file=${finding.file},line=${finding.line},title=modern-web-guidance/${guide}::${finding.message}`,
    );
  }
  console.error(`✗ ${where}  [${guide}]`);
  console.error(`    ${finding.message}`);
  console.error(`    > ${finding.lineContent?.trim() ?? ""}`);
  for (const k of rule.verifierRubric?.keepWhen ?? []) console.error(`    直す: ${k}`);
  for (const d of rule.verifierRubric?.dropWhen ?? []) console.error(`    見逃してよい: ${d}`);
  console.error(`    ガイド: pnpm exec modern-web-guidance retrieve ${guide}`);
}

const stale = allow.filter((_, i) => !used.has(i));
for (const a of stale) {
  console.error(
    `✗ modern-web-allow.json の ${a.guide} / ${a.file} はもう見つからない。この項目を消す`,
  );
}

if (errors.length > 0 || stale.length > 0) {
  console.error(
    `\nModern Web Guidance: 古い書き方 ${errors.length} 件、古い許可 ${stale.length} 件。` +
      "ガイドに沿って直すか、誤検出なら理由を添えて scripts/modern-web-allow.json に足す。",
  );
  process.exit(1);
}
console.log(
  `Modern Web Guidance: 古い書き方は見つからなかった（許可 ${allow.length} 件。legacy-scan が見るのはガイドの約 2 割）。`,
);
