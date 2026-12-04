# デプロイ手順

本番：<https://game.scene-hunter.workers.dev>（Cloudflare アカウント `scene-hunter`、ID `4723b654d7c87a32f3a5b3e260da5eec`）

Void がデプロイ時に作るリソース（ID は `void.lock.json`）：

- KV（binding `KV`）
- R2 バケット `scene-hunter-storage`（binding `STORAGE`）
- Rate Limiting（`RL_CREATE` など、`void.config.ts`）

## 1. 鍵を作る

サーバーの署名鍵（Ed25519）と HMAC の鍵を作る。秘密の値は画面にもファイルにも残さず、そのまま `void secret put` に渡す。表示するのは公開鍵だけにする。

```sh
OUT=$(node -e "
const { subtle } = globalThis.crypto;
const b64u = (b) => Buffer.from(b).toString('base64url');
(async () => {
  const k = await subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  console.log(b64u(await subtle.exportKey('pkcs8', k.privateKey)) + ' ' + b64u(await subtle.exportKey('raw', k.publicKey)));
})();")
printf %s "${OUT%% *}" | pnpm exec void secret put SERVER_SIGNING_KEY
echo "VITE_SERVER_PUBLIC_KEY=${OUT##* }"   # 公開鍵。env.ts の既定値と下の「現在の公開鍵」を書き換える
unset OUT

node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64url'))" \
  | pnpm exec void secret put HMAC_SECRET
```

署名鍵を作り直したら、同じ公開鍵でビルドし直す（公開鍵はブラウザの JS に埋め込まれる）。

現在の公開鍵（秘密ではない）：

```
VITE_SERVER_PUBLIC_KEY=60Zo_80nnrlNyFbUl6XrDFko36Vaqj0KTmh0yduAG34
```

## 2. API トークン（ダッシュボードで作る）

cf CLI の OAuth では API トークンを作れないので、ダッシュボードで作る。

- Realtime（MoQ）を編集できるアカウント API トークン → `CF_API_TOKEN`
  - アカウント `scene-hunter` の MoQ Relays を作成・削除できること。確かめ方：`curl -H "Authorization: Bearer <token>" https://api.cloudflare.com/client/v4/accounts/4723b654d7c87a32f3a5b3e260da5eec/moq/relays` が `"success": true` を返す。
- R2 の API トークン（Object Read & Write、バケット `scene-hunter-storage` に限定） → `R2_ACCESS_KEY_ID` と `R2_SECRET_ACCESS_KEY`

## 3. 秘密情報を登録する

`void secret put` は標準入力から値を読む。

```sh
printf %s 4723b654d7c87a32f3a5b3e260da5eec | pnpm exec void secret put CF_ACCOUNT_ID
printf %s scene-hunter-storage | pnpm exec void secret put R2_BUCKET
pnpm exec void secret put CF_API_TOKEN          # 対話で入力（伏せ字）
pnpm exec void secret put R2_ACCESS_KEY_ID
pnpm exec void secret put R2_SECRET_ACCESS_KEY
pnpm exec void secret put QWEN_API_KEY          # 任意。Workers AI の無料枠を超えたときの切り替え先
pnpm exec void secret list
```

`env.ts` の必須の値（`QWEN_API_KEY` 以外）がリモートに無いと、`void deploy` はアップロードしない。

注意：Void は `CF_API_TOKEN` という環境変数を Cloudflare の認証情報として読む。デプロイするシェルに `.env` の `CF_API_TOKEN` を export しない。

## 4. R2 の CORS と Lifecycle

```sh
CLOUDFLARE_ACCOUNT_ID=4723b654d7c87a32f3a5b3e260da5eec scripts/r2-setup.sh
```

本番のオリジンと `http://localhost:5173` からの PUT と GET（ヘッダー `content-type`）を許し、`rooms/` 以下を 1 日で消す。

## 5. デプロイ

`main` に push すると、Cloudflare の Workers Builds がデプロイする（GitHub Actions の CI の結果は待たない）。設定は次のとおり（`cf builds triggers list --external-script-id <Worker の ID>` で見られる）。

| 項目 | 値 |
|---|---|
| ブランチ | `main` |
| Build command | `pnpm run build` |
| Deploy command | `pnpm exec void deploy --platform cloudflare && pnpm deploy:settings` |
| ビルド用の環境変数 | `CLOUDFLARE_WORKERS_SUBDOMAIN=scene-hunter` |

Workers Builds は `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を自動で渡すので、Void のログインは要らない。pnpm の版は `package.json` の `packageManager` で決まる（無いと pnpm 9 が使われ、install が止まる）。デプロイの後は `pnpm e2e:prod` で本番を 1 ゲーム通す。

### 手元からデプロイするとき

デプロイは、コミット済みの HEAD をきれいに取り出した作業ツリーから行う。手元の作業ツリーには、まだコミットしていない変更や作業中のファイルが残っていることがあり、そのままデプロイするとそれも本番に載る（一度、作業中の変更を載せてしまい、すぐに HEAD から出し直した）。

`SH_E2E`（e2e テストのモード）を export したシェルではデプロイしない。`void.config.ts` は `SH_E2E` があると build と deploy を止める（そのまま進むと Workers AI の binding の無い Worker ができる）。下の手順では、念のため `env -u SH_E2E` で外して実行する。

```sh
git worktree add --detach ../sh-deploy HEAD   # HEAD だけの作業ツリー（ブランチは作らない）
cd ../sh-deploy
pnpm install --frozen-lockfile
env -u SH_E2E CLOUDFLARE_WORKERS_SUBDOMAIN=scene-hunter pnpm exec void deploy --platform cloudflare
env -u SH_E2E pnpm deploy:settings   # void.config.ts の observability を Worker に反映する
curl https://game.scene-hunter.workers.dev/api/health   # {"ok":true}
pnpm exec playwright install chromium && pnpm e2e:prod   # 本番で 1 ゲーム通す（Relay を 1 つ作り、AI を 3 回使う）
cd -
git worktree remove ../sh-deploy
```

`git worktree remove` は、取り出した作業ツリーに変更があると止まる。そのときは中身を確かめてから `--force` で消す。

Void 1.1.11 は版に属さない設定（observability）を Cloudflare に送らない。`pnpm deploy:settings` は `void.config.ts` の値を script-settings に PATCH する（`CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` が要る）。

Qwen への切り替え（Workers AI の無料枠を使い切ったときのヒントの生成）は、`QWEN_API_KEY` を登録するまで動かない。いまは登録しておらず、本物のキーで呼んだことも無い。モデル ID と思考の止め方は Alibaba の文書で確かめた（`src/server/hints.ts`）。Cloudflare AI Gateway は Alibaba を振り分け先に持たないので、Qwen は `src/server/qwen.ts` から直接呼ぶ。入口は既定で `dashscope-intl.aliyuncs.com` で、ワークスペースの入口を使うなら `QWEN_BASE_URL` を登録する。登録していない間に Workers AI の無料枠を使い切ると、ヒントの生成は失敗し、GM の画面にやり直しと解散のボタンが出る。キーを登録する前に、本物のキーで 1 回呼んで確かめ、部屋ごとの `RL_HINTS`（60 秒に 3 回）より厳しい上限を Qwen の側に置く。

`.env` に `CF_API_TOKEN` を置くと Void がそれをデプロイに使うので、置かない（MoQ のトークンは `MOQ_TOKEN` などの別名にする）。

Void はブラウザでログインする（`void cloudflare login`）。ブラウザを使えないときは `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` をシェルに渡す。

公開鍵 `VITE_SERVER_PUBLIC_KEY` は `env.ts` の既定値に置いてあるので、シェルで渡さなくてよい。`CLOUDFLARE_WORKERS_SUBDOMAIN` は、Void がデプロイ前の版をプレビュー URL で確かめるのに使う（成功すると Void が覚える）。

### 初回だけ：workers.dev を有効にする

最初のデプロイでは Worker の workers.dev とプレビュー URL が無効のままになり、Void の確認（`/__void/ready`）が通らなかった。`void.config.ts` の `workers_dev` と `preview_urls` は確認が通った後に反映されるため。一度だけ API で有効にした：

```sh
curl -X POST -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'content-type: application/json' \
  -d '{"enabled":true,"previews_enabled":true}' \
  "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/workers/scripts/game/subdomain"
```

## 既知の問題

### Void 1.1.11：秘密情報があると Rate Limiting binding をアップロードできない（1.2.0 で解決済み）

- 上流の Issue：<https://github.com/voidzero-dev/void/issues/462>
- 症状：`cloudflare.ratelimits` に binding を置き、`void secret put` で秘密情報を登録してから `void deploy --platform cloudflare` すると `Cloudflare binding RL_CREATE cannot be uploaded with pinned secrets.` で止まった。秘密情報を引き継ぐアップロードの `bindingsFromOutput` に Rate Limiting の case が無かったため。
- 1.1.11 では `patches/void@1.1.11.patch` で case を足していたが、Void 1.2.0 以降は上流に `case "rate-limit"`（`{ name, type: "ratelimit", namespace_id, simple }` に変換）が入ったので、パッチと `patchedDependencies` は消した。

### Void 1.13.1：秘密情報を環境変数で渡すと void dev が起動しない

- 症状：`HMAC_SECRET` など `env.ts` で必須の秘密情報を環境変数（e2e の webServer など）で渡して `void dev` を動かすと、`Worker var HMAC_SECRET conflicts with a Cloudflare binding of the same name.` で止まる。1.13.0 までは起きない。
- 原因：dev では環境変数を Worker の vars に入れるが、1.13.1 から必須の秘密情報も同じ名前の binding として足され、`toNativeCloudflareConfig` が名前の重なりを例外にするようになった。
- 対処：Void は 1.13.0 に止めている（lockfile）。上流で直ったら上げる。Renovate の更新 PR で e2e が通るかで確かめられる。

### Rate Limiting は厳密ではない

Cloudflare の Rate Limiting はデータセンターごとに数え、結果の反映が遅れる。`RL_CREATE`（60 秒に 2 回）でも、続けて 10 回送ると 429 になるのは 6 回目前後からだった。

## ローカル開発

`pnpm dev` は `.env` とシェルの値を読む。必須の値が無いと警告を出すが起動はする。部屋を作るなどサーバーの秘密情報を使う API は、値が無いと `missing secret <NAME>` で失敗する。
