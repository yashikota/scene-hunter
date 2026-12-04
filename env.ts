import { defineEnv, string } from "void/env";

// 秘密情報は `void secret put` で登録する（手順は docs/deploy.md）。
// void deploy は必須の値がリモートに無ければアップロードを止める。
// QWEN_API_KEY は Workers AI の無料枠を超えたときの切り替え先なので、無くても動く。
// VITE_SERVER_PUBLIC_KEY は公開値なので既定値に置く。鍵を作り直したらここも書き換える（docs/deploy.md）。
export default defineEnv({
  HMAC_SECRET: string(),
  SERVER_SIGNING_KEY: string(),
  CF_API_TOKEN: string(),
  CF_ACCOUNT_ID: string(),
  R2_ACCESS_KEY_ID: string(),
  R2_SECRET_ACCESS_KEY: string(),
  R2_BUCKET: string(),
  QWEN_API_KEY: string().optional(),
  // Qwen の入口（ワークスペースの https://{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1）。
  // 無ければ src/server/qwen.ts の旧い入口を使う。
  QWEN_BASE_URL: string().optional(),
  // e2e テスト（pnpm e2e）の void dev だけで '1' にする。本番では設定しない（src/server/e2e.ts）。
  SH_E2E: string().optional(),
  SH_E2E_RELAY_URL: string().optional(),
  VITE_SERVER_PUBLIC_KEY: string().default("60Zo_80nnrlNyFbUl6XrDFko36Vaqj0KTmh0yduAG34"),
});
