import { expect, test } from "@playwright/test";
import { SafariSession } from "./webdriver";

// 本物の Safari（safaridriver）で、手元の moq-relay と SH_E2E の void dev を相手に遊ぶ。
// Playwright は Safari そのものを動かせないので、ブラウザの操作は WebDriver で送り、
// サーバーの起動・待ち合わせ・やり直し・レポートは Playwright Test に任せる（playwright.safari.config.ts）。
// Safari の WebDriver は同時に 1 つのセッションしか持てないので、1 人 = 1 つのウィンドウにする。
// localStorage はウィンドウ間で共有されるが、部屋ごとの自分（sh:me:{code}）は sessionStorage なので分かれる。

const ROUNDS = 3;

/** 物理カメラだけを差し替える。video / canvas / JPEG の処理は Safari のものをそのまま通す。 */
const FAKE_CAMERA = `
  if (window.__safariCamera) return;
  const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 480;
  const ctx = canvas.getContext('2d');
  setInterval(() => {
    ctx.fillStyle = '#00a040'; ctx.fillRect(0, 0, 640, 480);
    ctx.fillStyle = '#fff'; ctx.fillText(String(Date.now()), 20, 30);
  }, 100);
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
    value: async () => canvas.captureStream(10), configurable: true,
  });
  window.__safariCamera = canvas;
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
        const text = `${await safari.url()}\n\n${await safari.bodyText()}`;
        // CI の成果物を開かなくても分かるよう、ログにも出す
        console.log(`[safari] window ${i}: ${text.slice(0, 2000)}`);
        await info.attach(`window-${i}.txt`, { body: text, contentType: "text/plain" });
      } catch {}
    }
  }
  await safari.quit().catch(() => {});
  safari = undefined;
});

test("本物の Safari で手元の relay につながり、60 秒ごとの接続の交換をまたいで届き続ける", async ({
  baseURL,
}) => {
  test.setTimeout(300_000);
  const s = safari!;
  await s.goto(baseURL!);
  const result = await s.execAsync<{ error?: string; samples?: unknown; stages?: unknown }>(`
    const done = arguments[arguments.length - 1];
    const stages = [];
    (async () => {
      const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
      const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
      const pubkey = btoa(String.fromCharCode(...raw)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
      const r = await fetch('/api/rooms', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Safari CI', pubkey, locale: 'en' }) });
      if (!r.ok) throw new Error('create room: ' + r.status);
      const { moqUrl } = await r.json();
      stages.push({ stage: 'room', userAgent: navigator.userAgent });
      const { MoqSession, createMoqNetConnector, keepSubscribed } = await import('/src/client/moq/session.ts');
      const connector = createMoqNetConnector();
      if (connector.maxSessionAgeMs !== 60000) throw new Error('WebKit rotation not enabled');
      let connections = 0;
      const counted = { ...connector, connect: async (u) => { const c = await connector.connect(u); connections++; return c; } };
      const a = new MoqSession(moqUrl, counted), b = new MoqSession(moqUrl, counted);
      let timer, stop;
      try {
        await Promise.all([a.start(), b.start()]);
        stages.push({ stage: 'connected' });
        const writer = a.publish('safari-ci', 'state');
        let received = 0, last = -1, sent = 0;
        stop = keepSubscribed(b, 'safari-ci', 'state', (bytes) => { last = Number(new TextDecoder().decode(bytes)); received++; });
        timer = setInterval(() => writer.snapshot(new TextEncoder().encode(String(++sent))), 1000);
        const samples = [];
        for (let i = 0; i < 13; i++) {
          await new Promise((r) => setTimeout(r, 10000));
          if (last < sent - 5) throw new Error('delivery stalled at ' + (i + 1) * 10 + 's (last ' + last + ', sent ' + sent + ')');
          samples.push({ seconds: (i + 1) * 10, received, last, connections });
        }
        if (connections < 6) throw new Error('two rotations per peer not observed: ' + connections);
        return { stages, samples };
      } finally { clearInterval(timer); stop?.(); a.close(); b.close(); }
    })().then(done, (e) => done({ error: String(e), stages }));
  `);
  await test.info().attach("result.json", {
    body: JSON.stringify(result, null, 2),
    contentType: "application/json",
  });
  expect(result.error, JSON.stringify(result.stages)).toBeUndefined();
});

test("本物の Safari の 3 つのウィンドウで部屋を作って入り、3 ラウンド遊んで最終結果まで進む", async ({
  baseURL,
}) => {
  test.setTimeout(600_000);
  const s = safari!;
  const camera = () => s.exec(FAKE_CAMERA);

  // GM：部屋を作り、GM として遊ぶ側にする
  await s.goto(baseURL!);
  await s.exec("localStorage.setItem('sh:locale', 'ja')");
  await s.goto(baseURL!);
  const gm = await s.currentWindow();
  await s.clickButton("部屋を作る");
  await s.fill('input[placeholder="名前"]', "サファリGM");
  await s.clickButton("部屋を作る");
  const roleLabel = await s.waitFor("role button", async () => {
    for (const label of ["管理者になる（ゲーム参加不可）", "ゲームマスターになる"])
      if (await s.findButton(label)) return label;
    return null;
  });
  if (roleLabel === "ゲームマスターになる") await s.clickButton(roleLabel);
  await s.waitFor("GM role", () => s.findButton("管理者になる（ゲーム参加不可）"));
  const code = await s.waitFor("room url", async () => /\/r\/(\d{6})$/.exec(await s.url())?.[1]);
  await camera();

  // プレイヤー：共有リンクから入る
  const players: string[] = [];
  for (const name of ["サファリA", "サファリB"]) {
    players.push(await s.newWindow());
    await s.goto(`${baseURL}/r/${code}`);
    await s.fill('input[placeholder="名前"]', name);
    await s.clickButton("部屋に入る");
    await s.waitText("GM の開始を待っています");
    await camera();
  }

  await s.switchTo(gm);
  await s.waitText(/(^|\s)3 人(\s|$)/);
  await s.clickButton("ゲームを始める");

  for (let round = 1; round <= ROUNDS; round++) {
    await test.step(`ラウンド ${round}`, async () => {
      await s.switchTo(gm);
      await s.waitText(`ROUND ${round} / ${ROUNDS}`);
      await s.clickButton("この場で撮影する");
      await s.clickButton("この写真をお題にする");
      await s.clickButton("探しに行く！", 60_000);

      for (const p of players) {
        await s.switchTo(p);
        await s.waitText("e2e hint 1");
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
