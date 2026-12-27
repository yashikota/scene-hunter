import { registerHooks } from "node:module";
import { parentPort } from "node:worker_threads";
import type { WorkerInit } from "./messages";

// 負荷テストのスレッドの入り口。Node がそのまま TypeScript を読むので、拡張子の無い import に .ts を補ってから本体を読む。
registerHooks({
  resolve: (specifier, context, next) =>
    next(/^\.\.?\/(?:.*\/)?[^./]+$/u.test(specifier) ? `${specifier}.ts` : specifier, context),
});
// @moq/net は接続や購読のたびに console.debug に書く。人数分がたまると、それだけで遅くなるので捨てる。
console.debug = () => {};

if (!parentPort) throw new Error("worker_threads から起動する");
const parent = parentPort;
parent.once("message", (init: WorkerInit) => {
  void (async () => {
    if (init.role === "relay") (await import("./relayHost")).hostRelay(parent, init);
    else (await import("./playersHost")).hostPlayers(parent, init);
    parent.postMessage({ type: "ready" }, []);
  })();
});
