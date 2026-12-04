import { expect, test } from "@playwright/test";
import { SafariSession } from "./webdriver";

// 本物の Safari（safaridriver）で、手元の moq-relay と SH_E2E の void dev を相手に遊ぶ。
// Playwright は Safari そのものを動かせないので、ブラウザの操作は WebDriver で送り、
// サーバーの起動・待ち合わせ・やり直し・レポートは Playwright Test に任せる（playwright.safari.config.ts）。
// Safari の WebDriver は同時に 1 つのセッションしか持てないので、1 人 = 1 つのタブにする。
// localStorage はタブ間で共有されるが、部屋ごとの自分（sh:me:{code}）は sessionStorage なので分かれる。

const ROUNDS = 3;

/**
 * アプリの video の扱いを記録する（失敗したときに原因を読むため）。srcObject の差し替え・play・pause・load を
 * 呼び出し元のスタックつきで残し、ページが読み直されたかは __mediaTraceAt（入れた時刻）が残っているかで分かる。
 */
const MEDIA_TRACE = `
  if (window.__mediaTrace) return;
  const trace = (window.__mediaTrace = []);
  window.__mediaTraceAt = Date.now();
  const t0 = performance.now();
  const where = () => (new Error().stack || '').split('\\n').slice(2, 5).map((l) => l.trim()).join(' < ');
  const note = (m) => trace.push(Math.round(performance.now() - t0) + 'ms ' + m);
  const proto = HTMLMediaElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'srcObject');
  Object.defineProperty(proto, 'srcObject', {
    configurable: true,
    get() { return desc.get.call(this); },
    set(v) { note('srcObject = ' + (v ? 'stream ' + v.id.slice(0, 8) : 'null') + ' @ ' + where()); desc.set.call(this, v); },
  });
  const play = proto.play;
  proto.play = function () {
    note('play() @ ' + where());
    const p = play.call(this);
    p.then(() => note('play ok ' + this.videoWidth + 'x' + this.videoHeight), (e) => note('play ' + e.name + ': ' + e.message));
    return p;
  };
  for (const name of ['pause', 'load']) {
    const f = proto[name];
    proto[name] = function () { note(name + '() @ ' + where()); return f.apply(this, arguments); };
  }
  const toBlob = HTMLCanvasElement.prototype.toBlob;
  HTMLCanvasElement.prototype.toBlob = function (cb, ...rest) {
    const size = this.width + 'x' + this.height;
    return toBlob.call(this, (b) => { note('toBlob ' + size + ' ' + rest[0] + ' -> ' + (b ? b.size : 'null')); cb(b); }, ...rest);
  };
  document.addEventListener('visibilitychange', () => note('visibility ' + document.visibilityState));
`;

let safari: SafariSession | undefined;

test.beforeEach(async () => {
  safari = await SafariSession.start();
  test.info().annotations.push({ type: "Safari", description: safari.browserVersion });
});

test.afterEach(async () => {
  if (!safari) return;
  const info = test.info();
  if (info.status !== info.expectedStatus) {
    for (const [i, handle] of (await safari.windows().catch(() => [])).entries()) {
      try {
        await safari.switchTo(handle);
        await info.attach(`window-${i}.png`, {
          body: await safari.screenshot(),
          contentType: "image/png",
        });
        const trace = await safari
          .exec<string>(
            "return JSON.stringify({ installedAt: window.__mediaTraceAt || null, trace: window.__mediaTrace || null })",
          )
          .catch(() => "?");
        const text = `${await safari.url()}\nmedia: ${trace}\n\n${await safari.bodyText()}`;
        // CI の成果物を開かなくても分かるよう、ログにも出す
        console.log(`[safari] window ${i}: ${text.slice(0, 6000)}`);
        await info.attach(`window-${i}.txt`, { body: text, contentType: "text/plain" });
      } catch {}
    }
  }
  await safari.quit().catch(() => {});
  safari = undefined;
});

interface ProbeResult {
  error?: string;
  stages: unknown[];
  samples: { seconds: number; received: number; last: number; connections: number }[];
  transports: {
    url: string;
    pinned: boolean;
    offered: string[];
    protocol?: string;
    error?: string;
  }[];
  websockets: string[];
}

/**
 * Safari のページで、アプリの MoQ の接続（createMoqNetConnector + MoqSession）を 2 本張り、
 * 1 秒ごとに送って 10 秒ごとに届いているかを見る。WebTransport と WebSocket の生成は横取りして記録する。
 * rotate を false にすると 60 秒ごとの交換を止める（Safari 側の不具合がまだあるかを見るため）。
 */
async function deliveryProbe(
  s: SafariSession,
  baseURL: string,
  { rotate, seconds }: { rotate: boolean; seconds: number },
): Promise<ProbeResult> {
  await s.goto(baseURL);
  return s.execAsync<ProbeResult>(
    `
    const [rotate, seconds] = arguments;
    const done = arguments[arguments.length - 1];
    const stages = [], samples = [], transports = [], websockets = [];
    const NativeWebTransport = globalThis.WebTransport;
    globalThis.WebTransport = class extends NativeWebTransport {
      constructor(url, options) {
        super(url, options);
        const record = { url: String(url), pinned: Boolean(options?.serverCertificateHashes?.length), offered: options?.protocols ?? [] };
        transports.push(record);
        this.ready.then(() => { record.protocol = this.protocol; }, (e) => { record.error = String(e); });
      }
    };
    const NativeWebSocket = globalThis.WebSocket;
    globalThis.WebSocket = class extends NativeWebSocket {
      constructor(url, protocols) { websockets.push(String(url)); super(url, protocols); }
    };
    (async () => {
      const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
      const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
      const pubkey = btoa(String.fromCharCode(...raw)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
      const r = await fetch('/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Safari CI', pubkey, locale: 'en' }) });
      if (!r.ok) throw new Error('create room: ' + r.status);
      const { moqUrl } = await r.json();
      stages.push({ stage: 'room', userAgent: navigator.userAgent, moqUrl });
      const { MoqSession, createMoqNetConnector, keepSubscribed } = await import('/src/client/moq/session.ts');
      const connector = createMoqNetConnector();
      stages.push({ stage: 'connector', maxSessionAgeMs: connector.maxSessionAgeMs });
      let connections = 0;
      const counted = {
        ...connector,
        ...(rotate ? {} : { maxSessionAgeMs: undefined }),
        connect: async (u) => { const c = await connector.connect(u); connections++; return c; },
      };
      const a = new MoqSession(moqUrl, counted), b = new MoqSession(moqUrl, counted);
      let timer, stop;
      try {
        await Promise.all([a.start(), b.start()]);
        stages.push({ stage: 'connected' });
        const writer = a.publish('safari-ci', 'state');
        let received = 0, last = -1, sent = 0;
        stop = keepSubscribed(b, 'safari-ci', 'state', (bytes) => { last = Number(new TextDecoder().decode(bytes)); received++; });
        timer = setInterval(() => writer.snapshot(new TextEncoder().encode(String(++sent))), 1000);
        for (let t = 10; t <= seconds; t += 10) {
          await new Promise((r) => setTimeout(r, 10000));
          samples.push({ seconds: t, received, last, connections });
          if (last < sent - 5) throw new Error('delivery stalled at ' + t + 's (last ' + last + ', sent ' + sent + ')');
        }
      } finally { clearInterval(timer); stop?.(); a.close(); b.close(); }
    })().then(
      () => done({ stages, samples, transports, websockets }),
      (e) => done({ error: String(e), stages, samples, transports, websockets }),
    );
  `,
    rotate,
    seconds,
  );
}

async function attachProbe(name: string, result: ProbeResult): Promise<void> {
  console.log(`[safari] ${name}: ${JSON.stringify(result)}`);
  await test.info().attach(`${name}.json`, {
    body: JSON.stringify(result, null, 2),
    contentType: "application/json",
  });
}

// これまで Safari で踏んだ WebTransport の問題を、アプリの回避策が今も避けられているかを確かめる。
// - @moq/net が WebKit を一律に拒否する → 自分で作った WebTransport を渡してつながる
// - サブプロトコルを提示しないと draft-14 の互換になり Cloudflare Relay に拒否される → moq のサブプロトコルで合意する
// - 長くつなぐとフロー制御が枯渇して止まる（WebKit 319818）→ 60 秒ごとに交換し、交換をまたいで届き続ける
// - 双方向ストリームの作成が止まる（WebKit 312697）→ 交換のたびに新しい接続でストリームを作り直せている
// - WebSocket へは落とさない（WebTransport の失敗を隠さない）
test("本物の Safari で、これまでの WebTransport の不具合を踏まずに 60 秒ごとの交換をまたいで届き続ける", async ({
  baseURL,
}) => {
  test.setTimeout(300_000);
  const result = await deliveryProbe(safari!, baseURL!, { rotate: true, seconds: 130 });
  await attachProbe("rotation", result);
  expect(result.error, JSON.stringify(result.stages)).toBeUndefined();
  // 2 本 × （最初 + 2 回の交換）以上
  expect(result.samples.at(-1)?.connections).toBeGreaterThanOrEqual(6);
  expect(result.transports.length).toBeGreaterThanOrEqual(6);
  for (const t of result.transports) {
    // 手元の relay（http:）は https: に直し、自己署名の証明書を固定してつなぐ
    expect(t.url).toMatch(/^https:/);
    expect(t.pinned).toBe(true);
    expect(t.offered).toContain("moq-lite-03");
    expect(t.error).toBeUndefined();
    expect(t.protocol, "negotiated WebTransport subprotocol").toMatch(/^(moq|moqt-)/);
  }
  expect(result.websockets).toEqual([]);
});

// 回避策を外してよいかを知るための見張り。失敗にはせず、結果を注記に残す。
// 交換を止めても 150 秒届き続けるようになったら、WebKit 側が直った可能性がある（session.ts の TODO を参照）。
test("見張り：交換を止めると Safari の WebTransport はまだ止まるか", async ({ baseURL }) => {
  test.setTimeout(300_000);
  const result = await deliveryProbe(safari!, baseURL!, { rotate: false, seconds: 150 });
  await attachProbe("no-rotation", result);
  const description = result.error
    ? `交換なしでは止まった: ${result.error}（回避策はまだ必要）`
    : "交換なしでも 150 秒届き続けた（WebKit 側が直った可能性。実機と本番の Relay で確かめてから回避策を外す）";
  test.info().annotations.push({ type: "WebKit 319818", description });
  console.log(`[safari] WebKit 319818: ${description}`);
});

test("本物の Safari の 3 つのタブで部屋を作って入り、3 ラウンド遊んで最終結果まで進む", async ({
  baseURL,
}) => {
  test.setTimeout(600_000);
  const s = safari!;
  // 撮影のボタンは video.play() の成功で押せるようになる。最初のフレームが届いて映像の大きさが分かるまで待ってから撮る。
  const videoReady = () =>
    s.waitFor("camera frames", () =>
      s.exec<boolean>(
        "return [...document.querySelectorAll('video')].some((v) => v.readyState >= 2 && v.videoWidth > 0)",
      ),
    );

  // GM：部屋を作り、GM として遊ぶ側にする
  await s.goto(baseURL!);
  // 物理カメラだけを canvas の映像に差し替える（src/client/dev/fakeCamera.ts）。video / canvas / JPEG の処理は Safari のもの。
  // localStorage はタブ間で共有され、ページを読み直しても残る。
  await s.exec(
    "localStorage.setItem('sh:locale', 'ja'); localStorage.setItem('sh:e2e:fake-camera', '1')",
  );
  await s.goto(baseURL!);
  await s.exec(MEDIA_TRACE);
  const gm = await s.currentWindow();
  await s.clickButton("部屋を作る");
  await s.fill('input[placeholder*="名前"]', "サファリGM");
  await s.clickButton("部屋を作る");
  const roleLabel = await s.waitFor("role button", async () => {
    for (const label of ["管理者になる（ゲーム参加不可）", "ゲームマスターになる"])
      if (await s.findButton(label)) return label;
    return null;
  });
  if (roleLabel === "ゲームマスターになる") await s.clickButton(roleLabel);
  await s.waitFor("GM role", () => s.findButton("管理者になる（ゲーム参加不可）"));
  const code = await s.waitFor("room url", async () => /\/r\/(\d{6})$/.exec(await s.url())?.[1]);

  // プレイヤー：共有リンクから入る
  const players: string[] = [];
  for (const name of ["サファリA", "サファリB"]) {
    players.push(await s.newTab());
    await s.goto(`${baseURL}/r/${code}`);
    await s.exec(MEDIA_TRACE);
    await s.fill('input[placeholder*="名前"]', name);
    await s.clickButton("部屋に入る");
    await s.waitText("GM の開始を待っています");
  }

  await s.switchTo(gm);
  await s.waitText(/(^|\s)3 人(\s|$)/);
  await s.clickButton("ゲームを始める");

  for (let round = 1; round <= ROUNDS; round++) {
    await test.step(`ラウンド ${round}`, async () => {
      await s.switchTo(gm);
      await s.waitText(`ROUND ${round} / ${ROUNDS}`);
      await videoReady();
      await s.clickButton("この場で撮影する");
      await s.clickButton("この写真をお題にする");
      await s.clickButton("探しに行く！", 60_000);

      for (const p of players) {
        await s.switchTo(p);
        await s.waitText("e2e hint 1");
        await videoReady();
        await s.clickButton("撮影する");
        await s.clickButton("この写真で提出");
        await s.waitFor("submitted", async () => !(await s.findButton("この写真で提出")));
      }
      for (const p of players) {
        await s.switchTo(p);
        await s.waitText("みんなの写真");
      }

      await s.switchTo(gm);
      await s.waitText("お題に近い写真を選ぶ（最大 3 枚）");
      // 写真のハッシュが撮影のときと合う（保管先への PUT と GET を通った）ので、どれも有効
      const photos = await s.waitFor("two valid photos", async () => {
        const els = await s.findByScript(
          "return [...document.querySelectorAll('button[aria-pressed]')].filter(b => !b.disabled)",
        );
        return els.length === players.length ? els : null;
      });
      expect(await s.bodyText()).not.toContain("無効");
      for (const photo of photos) await s.click(photo);
      await s.clickButton(/枚で決定/);

      for (const w of [gm, ...players]) {
        await s.switchTo(w);
        await s.waitText(`ラウンド ${round} の結果`);
      }
      await s.switchTo(gm);
      await s.clickButton(round === ROUNDS ? "最終結果へ" : "次のラウンドへ");
    });
  }

  for (const w of [gm, ...players]) {
    await s.switchTo(w);
    await s.waitText("最終結果");
    await s.waitText("1 位");
  }
});

/**
 * アプリから切り離した最小の再現：video に映像を流し、フレームを canvas に写して JPEG にする。
 * source は camera（Safari の getUserMedia。自動操作中は Safari の用意する映像）か canvas（captureStream）。
 * race は StrictMode の二重実行を真似て、取りやめた起動の後始末をあとの起動の途中に挟む。
 */
const MEDIA_PROBE = `
  const [source, race] = arguments;
  const done = arguments[arguments.length - 1];
  const log = [];
  const t0 = performance.now();
  const note = (m) => log.push(Math.round(performance.now() - t0) + 'ms ' + m);
  const canvasStream = () => {
    const c = document.createElement('canvas'); c.width = 640; c.height = 480;
    const ctx = c.getContext('2d');
    const draw = () => { ctx.fillStyle = '#00a040'; ctx.fillRect(0, 0, 640, 480); ctx.fillStyle = '#fff'; ctx.fillText(String(Date.now()), 20, 30); };
    draw(); setInterval(draw, 100);
    return c.captureStream(10);
  };
  const open = async () => source === 'camera'
    ? navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
    : canvasStream();
  const toBlob = (c, type) => new Promise((r) => c.toBlob((b) => r(b ? b.size : null), type, 0.8));
  (async () => {
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.autoplay = false;
    document.body.append(video);
    for (const e of ['loadstart', 'emptied', 'abort', 'loadedmetadata', 'loadeddata', 'canplay', 'playing', 'pause', 'suspend', 'stalled', 'waiting', 'error'])
      video.addEventListener(e, () => note('event ' + e + ' rs=' + video.readyState + ' ' + video.videoWidth + 'x' + video.videoHeight));
    let first;
    if (race) {
      // 取りやめた起動：先に取ったストリームを video に入れてから止める（修正前の startCamera の動き）
      first = await open();
      note('first tracks ' + first.getVideoTracks().map((t) => t.label + ' ' + t.readyState).join());
    }
    const stream = await open();
    const track = stream.getVideoTracks()[0];
    note('track ' + (track && (track.label + ' ' + track.readyState + ' ' + JSON.stringify(track.getSettings()))));
    video.srcObject = stream;
    const playing = video.play().then(() => 'ok', (e) => e.name + ': ' + e.message);
    if (race) {
      video.srcObject = first;
      const p2 = video.play().then(() => 'ok', (e) => e.name + ': ' + e.message);
      for (const t of first.getTracks()) t.stop();
      if (video.srcObject === first) video.srcObject = null;
      note('race first play ' + (await p2));
      video.srcObject = stream;
      note('replay ' + (await video.play().then(() => 'ok', (e) => e.name + ': ' + e.message)));
    }
    note('play ' + (await playing));
    const deadline = Date.now() + 5000;
    while (!(video.readyState >= 2 && video.videoWidth > 0) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    note('frame ' + video.readyState + ' ' + video.videoWidth + 'x' + video.videoHeight);
    const c = document.createElement('canvas');
    c.width = video.videoWidth; c.height = video.videoHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(video, 0, 0, c.width, c.height);
    let pixel;
    try { pixel = Array.from(ctx.getImageData(c.width >> 1, c.height >> 1, 1, 1).data).join(','); }
    catch (e) { pixel = e.name; }
    note('pixel ' + pixel);
    note('toBlob jpeg ' + (await toBlob(c, 'image/jpeg')));
    note('toBlob png ' + (await toBlob(c, 'image/png')));
    try { note('toDataURL jpeg ' + c.toDataURL('image/jpeg', 0.8).length); } catch (e) { note('toDataURL ' + e.name); }
    // 写し先が別の canvas でも同じか（アプリは captureFrame の canvas を encodeJpeg でもう一度描き直す）
    const c2 = document.createElement('canvas'); c2.width = c.width; c2.height = c.height;
    c2.getContext('2d').drawImage(c, 0, 0);
    note('toBlob jpeg (redrawn) ' + (await toBlob(c2, 'image/jpeg')));
    for (const t of stream.getTracks()) t.stop();
    video.remove();
  })().then(() => done(log), (e) => { note('threw ' + e.name + ': ' + e.message); done(log); });
`;

// 記録だけ（失敗にはしない）：ゲームの撮影で使う経路が、この Safari と CI の上でどう振る舞うかを残す。
test("記録：Safari で映像を video に流して JPEG にできるか", async ({ baseURL }) => {
  test.setTimeout(180_000);
  const s = safari!;
  const results: Record<string, string[]> = {};
  for (const [source, race] of [
    ["canvas", false],
    ["canvas", true],
    ["camera", false],
    ["camera", true],
  ] as const) {
    await s.goto(baseURL!);
    const name = `${source}${race ? " + race" : ""}`;
    results[name] = await s
      .execAsync<string[]>(MEDIA_PROBE, source, race)
      .catch((e) => [String(e)]);
    console.log(`[safari] media ${name}: ${JSON.stringify(results[name])}`);
  }
  // 裏のタブ：映像を流し始めてすぐ別のタブを前に出し、3 秒後に戻る
  await s.goto(baseURL!);
  const front = await s.currentWindow();
  await s.exec(
    `window.__bg = null; (async () => { const run = new Function(${JSON.stringify(
      MEDIA_PROBE.replace(
        "const done = arguments[arguments.length - 1];",
        "const done = (v) => { window.__bg = v; };",
      ),
    )}); run('canvas', false); })();`,
  );
  const other = await s.newTab();
  await s.goto(baseURL!);
  await new Promise((r) => setTimeout(r, 3000));
  await s.switchTo(front);
  results["canvas in background tab"] = await s
    .waitFor("background probe", () => s.exec<string[] | null>("return window.__bg"))
    .catch((e) => [String(e)]);
  console.log(
    `[safari] media canvas in background tab: ${JSON.stringify(results["canvas in background tab"])}`,
  );
  void other;
  await test.info().attach("media.json", {
    body: JSON.stringify(results, null, 2),
    contentType: "application/json",
  });
});
