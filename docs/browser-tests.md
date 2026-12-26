# ブラウザとゲームの E2E

`Platform gameplay` は push / PR / 手動実行で、同じゲームテストを次の環境に流す。
OS ごとに 1 台のランナーを使い、手元の Relay と dev サーバーを 1 つ共有して、ブラウザごとに 1 つのワーカーで並べて流す。
ブラウザは `SH_E2E_PROJECTS`（`playwright.config.ts` の `PROJECTS` の名前をカンマ区切り）で選ぶ。

| OS | `SH_E2E_PROJECTS` | 中身 |
| --- | --- | --- |
| Linux | `chrome,firefox,android` | Chrome / Firefox / Chromium の Pixel 7 エミュレーション |
| Windows | `msedge,firefox` | Edge / Firefox |
| macOS | `chrome,webkit,safari` | Chrome / Playwright の WebKit / 本物の Safari.app |

ローカル Relay と本物のブラウザを使い、3 人での 3 ラウンド、撮影・アップロード・写真選定・採点・最終結果、および Admin への交代を確認する。
カメラ入力と Cloudflare 専用 API は E2E 用の依存へ置き換える。
Relay は固定バージョンの OS 別バイナリを SHA-256 で検証する。

macOS では 3 コアを取り合って WebKit の通信が時間切れになるので、`webkit` は `safari` が終わってから流す（`playwright.config.ts` の `RUN_AFTER`）。
`safari` は Playwright の WebKit ではなく、macOS runner の Safari 本体を safaridriver（W3C WebDriver）で操作する（`tests/safari/*.spec.ts`）。
Playwright は Safari 本体を動かせないため、テストの実行・サーバー起動・やり直し・レポートは Playwright Test に任せ、ブラウザ操作だけを `tests/safari/webdriver.ts` から WebDriver に送る。
手元の Relay の自己署名証明書は `serverCertificateHashes`（Safari 26.4 以降）で固定する。
カメラは差し替えない。自動操作中の Safari は getUserMedia に Safari の Mock の映像を返すので、撮影・JPEG 化・アップロードは本番と同じコードを通る。
GitHub Actions の macOS（Safari 27.2）では GPU の canvas を読み戻せない（`getImageData` / `toBlob` / `toDataURL` が失敗する）。
撮影と JPEG 化の canvas は `willReadFrequently` で CPU に置いているので影響しない。GPU の canvas が読めるようになったかは、記録用のテストの結果に残る。
これまで Safari で踏んだ WebTransport の問題（@moq/net の WebKit 拒否、サブプロトコル、長時間通信の停止、WebSocket への退避）を避けられているかを、130 秒の送受信と 60 秒ごとの交換で確かめ、3 タブで 3 ラウンドを通す。
あわせて、交換を止めても届き続けるか（WebKit 側の修正）を見張りとして記録する（失敗にはしない）。

`Native Safari transport` は手動実行する。
macOS runner の Safari 本体を SafariDriver で操作し、本番の Cloudflare Relay へ接続する（手元の Relay との違いを見るため）。
WebTransport 接続、双方向ストリーム、MoQ 接続、130 秒の送受信と 60 秒ごとの交換を確認した後、3 人・3 ラウンドのゲームを通す。
ゲームのカメラ入力だけを canvas の MediaStream に置き換え、アップロード・AI・採点は本番を使う。
部屋と Relay を作り、AI を呼ぶので通常の PR CI から自動実行しない。
同じ workflow の `chromium` は、Linux の Chromium から本物の Relay につなぎ、配信・購読・後からの購読を確かめる（`scripts/check-relay.ts`）。
つなぐ draft は手元の `src/server/relay.ts` に合わせるので、draft を切り替える変更をデプロイの前に試せる。`safari` を外すと、これだけを動かす。

失敗時はスクリーンショット、進行ログ、ブラウザ/OS 別の成果物を GitHub Actions から取得する。
Safari と Playwright WebKit は別の実行環境として扱う。
Android エミュレーションは Android 実機の検証ではなく、macOS Safari は iOS Safari 実機の検証ではない。
