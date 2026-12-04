# 決定的シミュレーションテスト（DST）

`pnpm dst`（`tests/dst`）は、本物の `GmEngine` と `PlayerEngine`、本物の `@moq/net`（moq-lite のやり取り）を、
ネットワークを使わずに 1 つのプロセスの中で動かし、1 ゲームを通す。ブラウザの e2e（`tests/e2e`、`docs/browser-tests.md`）は
そのまま残し、DST はその横に足したもの。

## 何を変えて回すか

1 つのシードから次のものがすべて決まる。シードを変えて何度も回し、順番に頼ったバグを探す
（PR 6 で見つかった「2 つの Track の join のどちらが先に処理されるか」のようなもの）。

- ネットワーク：ストリームごとの順番は守りつつ、どのストリームのバイトが先に届くか、どれだけ遅れるか
- 非同期の暗号（署名・検証・ハッシュ）：本物の WebCrypto で計算し、終わった順ではなくシードで決めた順に返す
- 時計：`setTimeout` / `setInterval` / `Date` は偽物。届くものが無いときだけ次のタイマーまで進める
- 乱数：`crypto.getRandomValues` と `randomUUID`
- 障害：回線をときどき切る（GM もプレイヤーも、つなぎ直しまで含めて確かめる）

同じシードなら同じ順番で動く（`tests/dst/game.test.ts` の「同じシードなら…」で確かめている）。

## 落ちたとき

失敗のメッセージにシードが出る。

```sh
SH_DST_SEED=103 pnpm dst      # そのシードだけを同じ順番で再現する
SH_DST_RUNS=1000 pnpm dst     # 多めに回す（CI は 100）
```

## 作り

- `memTransport.ts`：メモリの中の WebTransport の組。バイトは `deliver` を通して相手に届く
- `memRelay.ts`：メモリの中の Relay。`@moq/net` の `Connection.accept`（サーバー側のハンドシェイク）で各接続を受け、
  `Origin`（moq-relay の origin と同じ作りの経路表）で中継する。クライアントは本番と同じ `createMoqNetConnector` を使う
- `sim.ts`：シードで順番を決めるスケジューラー
- `world.ts` / `scenario.ts`：部屋を作り、ゲームを進め、全員の画面が GM と同じ最終結果になることを確かめる

## 本番との違い

- 本番の Relay（Cloudflare）は Rust 製。DST の Relay は `@moq/net`（JS）なので、JS どうしの組み合わせでだけ
  「購読のストリームが SUBSCRIBE_END なしに閉じた」と `@moq/net` の中で投げられることがある。ゲームの進み方には関わらないので、
  `vite.config.ts` でこれだけを見逃している
- Relay のトークンによるパスの制限、WebTransport やブラウザに固有の振る舞い（Firefox の再読み込みなど）は再現しない。
  そこはブラウザの e2e で確かめる
- 画面と HTTP の API は通さない（写真のアップロードやヒントは GM のアクションを直接入れる）
