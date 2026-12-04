// Modern Web Guidance（https://developer.chrome.com/docs/modern-web-guidance）の legacy-scan の結果を読み、
// 古い書き方が見つかったら失敗にする。legacy-scan は見つけても exit 0 を返すので、ここで判定する。
// 使い方：pnpm lint:web（legacy-scan --json の出力を標準入力で受ける）
//
// legacy-scan は機械的な検出なので、誤検出もある。各 finding の Keep when / Drop when を読んで、
// 直す必要が無いと判断したものだけ scripts/modern-web-allow.json に理由つきで足す。
// 足したものが見つからなくなったら（直した、消した）、その行も消す（古い許可が残らないように失敗にする）。
import { readFileSync } from "node:fs";
import * as v from "valibot";

const AllowSchema = v.array(
  v.object({
    guide: v.pipe(v.string(), v.minLength(1)),
    file: v.pipe(v.string(), v.minLength(1)),
    reason: v.pipe(v.string(), v.trim(), v.minLength(1)),
  }),
);

const FindingSchema = v.object({
  file: v.string(),
  line: v.number(),
  message: v.string(),
  lineContent: v.optional(v.string()),
});

const ReportSchema = v.object({
  guides: v.array(
    v.object({
      guideId: v.string(),
      rules: v.optional(
        v.array(
          v.object({
            verifierRubric: v.optional(
              v.object({
                keepWhen: v.optional(v.array(v.string())),
                dropWhen: v.optional(v.array(v.string())),
              }),
            ),
            findings: v.optional(v.array(FindingSchema)),
          }),
        ),
      ),
    }),
  ),
});

type Rule = NonNullable<v.InferOutput<typeof ReportSchema>["guides"][number]["rules"]>[number];
type Finding = v.InferOutput<typeof FindingSchema>;

const ALLOW_FILE = new URL("./modern-web-allow.json", import.meta.url);
const inCi = Boolean(process.env.GITHUB_ACTIONS);

const allowResult = v.safeParse(AllowSchema, JSON.parse(readFileSync(ALLOW_FILE, "utf8")));
if (!allowResult.success) {
  console.error(
    "modern-web-allow.json の項目には guide、file、reason（空でない）が要る:\n" +
      v.summarize(allowResult.issues),
  );
  process.exit(1);
}
const allow = allowResult.output;

const input = readFileSync(0, "utf8");
let raw: unknown;
try {
  raw = JSON.parse(input);
} catch {
  console.error("legacy-scan の出力を JSON として読めなかった:\n" + input.slice(0, 2000));
  process.exit(1);
}
const reportResult = v.safeParse(ReportSchema, raw);
if (!reportResult.success) {
  console.error(
    "legacy-scan の出力の形が想定と違う:\n" +
      v.summarize(reportResult.issues) +
      "\n" +
      input.slice(0, 2000),
  );
  process.exit(1);
}
const report = reportResult.output;

const used = new Set<number>();
const errors: { guide: string; rule: Rule; finding: Finding }[] = [];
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
