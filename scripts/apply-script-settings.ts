// void.config.ts の observability を Worker の script-settings に反映する。
// Void 1.1.11 は版ごとにアップロードするだけで、版に属さないこの設定を送らないので、デプロイのあとに実行する。
// 使い方: CLOUDFLARE_API_TOKEN と CLOUDFLARE_ACCOUNT_ID をシェルに渡して node scripts/apply-script-settings.ts
import * as v from "valibot";
import config from "../void.config.ts";

/** Cloudflare API の応答のうち、ここで読むところ。 */
const ResponseSchema = v.object({
  success: v.boolean(),
  errors: v.optional(v.array(v.unknown())),
  result: v.optional(v.object({ observability: v.unknown() })),
});

const token = process.env.CLOUDFLARE_API_TOKEN;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!token || !accountId) {
  console.error("CLOUDFLARE_API_TOKEN と CLOUDFLARE_ACCOUNT_ID が必要です");
  process.exit(1);
}

const { name, observability } = config.cloudflare;
const res = await fetch(
  `https://api.cloudflare.com/client/v4/accounts/${accountId}/workers/scripts/${name}/script-settings`,
  {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ observability }),
  },
);
const parsed = v.safeParse(ResponseSchema, await res.json());
if (!parsed.success || !parsed.output.success) {
  const errors = parsed.success ? parsed.output.errors : parsed.issues;
  console.error(`script-settings の更新に失敗しました: HTTP ${res.status}`, errors);
  process.exit(1);
}
console.log("observability:", JSON.stringify(parsed.output.result?.observability));
