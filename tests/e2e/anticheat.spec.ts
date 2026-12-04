import { expect, test, type Page } from "@playwright/test";
import type { ForgeInput, StoredGm } from "./browser/forgeTools";
import { closeAll, createRoom, expectLobbyCount, joinByCode, newPerson } from "./helpers";

// なりすまし：部屋の moqUrl を知る第三者が、GM の次の epoch（gm/{epoch + 1}）に「解散」のイベントを流す。
// 自分の鍵で署名したもの（GM の参加証を付けたもの、自分で作った GM の参加証を付けたもの）には、
// プレイヤーは従わない。最後に、同じ道で本物の GM の鍵で署名したものを流し、プレイヤーに届く道であることを確かめる
// （届いていないから従わなかった、という空振りでないことの確認）。
//
// 封筒の作り方とフレームの形はアプリのモジュールをそのまま使う（browser/forgeTools.ts を void dev が配る）。

const FORGE_TOOLS = "/tests/e2e/browser/forgeTools.ts";

/** ページに forgeTools.ts を読み込む（window.__shForge に入る）。 */
async function loadTools(page: Page): Promise<void> {
  await page.evaluate(async (url) => {
    await import(/* @vite-ignore */ url);
  }, FORGE_TOOLS);
}

async function readGm(page: Page, code: string): Promise<StoredGm> {
  await loadTools(page);
  return page.evaluate((c) => {
    if (!window.__shForge) throw new Error("forge tools are not loaded");
    return window.__shForge.readGm(c);
  }, code);
}

/** 第三者のページで、gm/{epoch} の state と events を publish し始める。 */
async function startForger(page: Page, moqUrl: string, epoch: number): Promise<void> {
  await loadTools(page);
  await page.evaluate(
    async ({ moqUrl, epoch }) => {
      if (!window.__shForge) throw new Error("forge tools are not loaded");
      await window.__shForge.startForger(moqUrl, epoch);
    },
    { moqUrl, epoch },
  );
}

/**
 * 封筒を作って state（スナップショット）と events に流す。
 * privateKey を省けば第三者自身の鍵で署名する。fakeGmCert なら、自分で署名した GM の参加証を付ける。
 */
async function forge(page: Page, o: ForgeInput): Promise<void> {
  await page.evaluate(async (input) => {
    if (!window.__shForge) throw new Error("forge tools are not loaded");
    await window.__shForge.forge(input);
  }, o);
}

/** 購読のやり直しは最大 2 秒おき。届いて処理されるのに十分な時間を待つ。 */
const SETTLE_MS = 4000;

test("第三者が自分の鍵で署名した GM のイベントには、プレイヤーは従わない", async ({ browser }) => {
  const gm = await newPerson(browser, "ジーエム");
  const alice = await newPerson(browser, "アリス");
  const bob = await newPerson(browser, "ボブ");
  const forger = await newPerson(browser, "forger");
  try {
    const code = await createRoom(gm);
    await joinByCode(alice, code);
    await joinByCode(bob, code);
    await expectLobbyCount(gm, 3);

    const real = await readGm(gm.page, code);
    expect(real.epoch).toBeGreaterThan(0);
    const epoch = real.epoch + 1;
    // 第三者はアプリと同じオリジンのページから Relay につなぐ（Chrome の Local Network Access のため）
    await forger.page.goto("/");
    await startForger(forger.page, real.moqUrl, epoch);

    const dissolved = (seq: number, pid = real.pid) => ({ pid, seq, epoch, type: "dissolved" });

    // 1. 本物の GM の pid と参加証を付け、第三者の鍵で署名したもの（署名が参加証の公開鍵に合わない）
    await forge(forger.page, { body: dissolved(100_000), cert: real.cert });
    await forger.page.waitForTimeout(SETTLE_MS);
    // 2. 自分で署名した GM の参加証を付け、別の pid を名乗るもの（参加証がサーバーの鍵で署名されておらず、
    //    pid も従っている GM と違う。どちらで捨てられたかまでは区別しない）
    await forge(forger.page, { body: dissolved(100_001, "forger-pid"), fakeGmCert: code });
    await forger.page.waitForTimeout(SETTLE_MS);

    for (const p of [alice, bob]) {
      await expect(p.page.getByText("GM の開始を待っています")).toBeVisible();
      await expect(p.page.getByText("部屋は解散しました")).toHaveCount(0);
    }
    await expect(gm.page.getByRole("button", { name: "ゲームを始める" })).toBeEnabled();

    // GM が途中で作り直されて（再読み込みや dev の HMR で）epoch が進むと、第三者の gm/{epoch} は GM 本人と
    // ぶつかり、下の対照が意味をなさなくなる。そうなっていないことを先に確かめる。
    expect((await readGm(gm.page, code)).epoch, "GM の epoch が途中で変わった").toBe(real.epoch);

    // 対照：同じ道で、本物の GM の鍵で署名したものなら従う
    await forge(forger.page, { body: dissolved(100_002), privateKey: real.privateKey });
    for (const p of [alice, bob]) {
      await expect(p.page.getByText("部屋は解散しました")).toBeVisible();
    }
  } finally {
    await closeAll([gm, alice, bob, forger]);
  }
});
