// 本物の Cloudflare Relay に Chromium からつなぎ、手元の src/client/moq/session.ts で配信と購読ができるかを確かめる。
// 部屋はデプロイ済みの Worker で作り、つなぐ draft は手元の relay.ts に合わせる（トークンはどの draft でも同じ）。
// draft を切り替える変更を、デプロイの前に本物の Relay で試すのに使う（.github/workflows/safari.yml の chromium）。
// 先に SH_CLIENT_ONLY=1 pnpm dev を動かしておく。
import { webcrypto } from "node:crypto";
import { chromium } from "@playwright/test";
import * as v from "valibot";
import { moqUrl } from "../src/server/relay.ts";

const ORIGIN = "https://game.scene-hunter.workers.dev";
const HARNESS = "http://localhost:5173";
const RoomSchema = v.object({ code: v.string(), roomToken: v.string(), moqUrl: v.string() });

const keys = await webcrypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
if (!("publicKey" in keys)) throw new Error("Ed25519 の鍵の組ができない");
const raw = new Uint8Array(await webcrypto.subtle.exportKey("raw", keys.publicKey));
const pubkey = btoa(String.fromCharCode(...raw))
  .replaceAll("+", "-")
  .replaceAll("/", "_")
  .replaceAll("=", "");
const res = await fetch(`${ORIGIN}/api/rooms`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    name: "Relay CI",
    pubkey,
    locale: "en",
  }),
});
if (!res.ok) throw new Error(`create room: ${res.status}`);
const room = v.parse(RoomSchema, await res.json());

const deployed = new URL(room.moqUrl);
const local = moqUrl(deployed.pathname.slice(1));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on("console", (m) => {
    // 接続先の URL にはトークンが入っているので出さない
    console.log(`[${m.type()}] ${m.text().replaceAll(deployed.pathname, "/<token>")}`);
  });
  await page.goto(HARNESS);
  // 今デプロイされている draft と手元の draft の両方で、WebTransport がつながるかを見る（回線の問題と切り分ける）
  for (const url of new Set([room.moqUrl, local])) {
    const ready: unknown = await page.evaluate(async (u) => {
      // Relay はサブプロトコルで draft を決める（draft-18 は無いと断る）
      const wt = new WebTransport(u, { protocols: ["moqt-16", "moqt-18"] });
      wt.closed.catch(() => {});
      const timeout = new Promise<string>((r) => setTimeout(() => r("timeout"), 10_000));
      const result = await Promise.race([
        wt.ready.then(
          () => "ready",
          (e: unknown) => String(e),
        ),
        timeout,
      ]);
      wt.close();
      return result;
    }, url);
    console.log(`WebTransport ${new URL(url).host}: ${String(ready)}`);
  }
  const result: unknown = await page.evaluate(`(async (url) => {
    const { MoqSession, createMoqNetConnector, keepSubscribed } = await import("/src/client/moq/session.ts");
    const connector = createMoqNetConnector();
    const a = new MoqSession(url, connector), b = new MoqSession(url, connector);
    const got = { announced: [], waited: [], blind: [], late: [], switched: [], events: [] };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const enc = (n) => new TextEncoder().encode(String(n));
    const dec = (to) => (bytes) => void to.push(Number(new TextDecoder().decode(bytes)));
    await Promise.all([a.start(), b.start()]);
    b.announced((path, active) => got.announced.push(path + ":" + active));
    // publish より先に購読しておき、見つかるまでやり直せることも見る
    keepSubscribed(b, "p/ci", "state", dec(got.waited));
    keepSubscribed(b, "p/ci", "state", dec(got.blind), { blind: true });
    await wait(1000);
    // 購読をやめてすぐ同じ Track を購読し直す（乗り換えのときの follow.ts の adopt と同じ）
    let first;
    first = keepSubscribed(b, "p/switch", "state", () => {
      if (!first) return;
      first();
      first = undefined;
      keepSubscribed(b, "p/switch", "state", dec(got.switched), { blind: true });
    });
    const other = a.publish("p/switch", "state");
    const state = a.publish("p/ci", "state"), events = a.publish("p/ci", "events");
    keepSubscribed(b, "p/ci", "events", dec(got.events), { maxAgeMs: 60000 });
    for (let i = 1; i <= 20; i++) {
      state.snapshot(enc(i));
      other.snapshot(enc(i));
      events.write(enc(i));
      if (i % 5 === 0) events.rotate();
      await wait(500);
    }
    // 途中から入った人に、最後のスナップショットが届く
    keepSubscribed(b, "p/ci", "state", dec(got.late), { blind: true });
    await wait(4000);
    a.close();
    b.close();
    return got;
  })(${JSON.stringify(local)})`);
  console.log(JSON.stringify(result));
  const got = v.parse(
    v.object({
      announced: v.array(v.string()),
      waited: v.array(v.number()),
      blind: v.array(v.number()),
      late: v.array(v.number()),
      switched: v.array(v.number()),
      events: v.array(v.number()),
    }),
    result,
  );
  const failures = [
    ...(got.announced.includes("p/ci:true") ? [] : ["announce が届かない"]),
    ...(got.waited.at(-1) === 20 ? [] : ["announce を待つ購読に最後の状態が届かない"]),
    ...(got.blind.at(-1) === 20 ? [] : ["announce を待たない購読に最後の状態が届かない"]),
    ...(got.late.at(-1) === 20 ? [] : ["後から購読した人に最後の状態が届かない"]),
    // 1 つ目を受けて購読し直すので、2 つ目までには届き始めるはず
    ...((got.switched[0] ?? Infinity) <= 3 && got.switched.at(-1) === 20
      ? []
      : ["購読し直した Track がすぐに届かない"]),
    ...(got.events.at(-1) === 20 && new Set(got.events).size === 20 ? [] : ["events が抜けている"]),
  ];
  if (failures.length > 0) throw new Error(failures.join("、"));
  console.log(`OK: ${new URL(local).host}`);
} finally {
  await browser.close();
  await fetch(`${ORIGIN}/api/rooms/${room.code}/close`, {
    method: "POST",
    headers: { Authorization: `Bearer ${room.roomToken}` },
  });
}
