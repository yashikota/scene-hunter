import { expect, test } from "@playwright/test";
import {
  closeAll,
  createRoom,
  expectLobbyCount,
  focus,
  gmBeginHunt,
  gmShoot,
  joinByCode,
  joinByLink,
  newPerson,
  CLOSED_TIMEOUT_MS,
  playerResubmit,
  playerSubmit,
  type Person,
} from "./helpers";
import { PRESENCE_TIMEOUT_MS } from "../../src/client/game/gmEngine";
import { CLOSING_GRACE_MS } from "../../src/shared/scoring";

// 1 ゲーム（3 ラウンド）を最後まで遊ぶ。GM と 2 人のプレイヤーがそれぞれ別のブラウザで、
// 手元の moq-relay を通してやり取りする。全員が提出すると、ターンは短い猶予のあと時間を待たずに終わる。

const ROUNDS = 3;

test("部屋を作り、番号とリンクで 2 人が入り、3 ラウンド遊んで最終結果まで進む", async ({
  browser,
}) => {
  const gm = await newPerson(browser, "ジーエム");
  const alice = await newPerson(browser, "アリス");
  const bob = await newPerson(browser, "ボブ");
  const players = [alice, bob];
  try {
    const code = await createRoom(gm);
    await joinByCode(alice, code);
    await joinByLink(bob, code);
    await expectLobbyCount(gm, 3);

    await gm.page.getByRole("button", { name: "ゲームを始める" }).click();

    for (let round = 1; round <= ROUNDS; round++) {
      await playRound(gm, players, round);
    }

    // 最終結果：全員に順位が出る
    for (const p of [gm, ...players]) {
      await expect(p.page.getByRole("heading", { name: "最終結果" })).toBeVisible();
      await expect(p.page.getByRole("listitem").filter({ hasText: "1 位" }).first()).toBeVisible();
    }
    // 部屋にいた人は、全ラウンドの写真を保存できる（お題 3 枚と、2 人の 3 ラウンドぶん）
    await alice.page.getByRole("button", { name: "写真を保存" }).click();
    await expect(alice.page.getByText("9 枚の写真を保存できます")).toBeVisible();
    const download = alice.page.waitForEvent("download");
    await alice.page.getByRole("button", { name: "ZIP でダウンロード" }).click();
    expect((await download).suggestedFilename()).toBe(`scene-hunter-${code}.zip`);
    await alice.page.getByRole("button", { name: "閉じる" }).click();
    // GM が公開したページは、部屋に入っていない人もリンクから見られ、GM が消すと見られなくなる
    await gm.page.getByRole("button", { name: "写真を保存・公開" }).click();
    await gm.page.getByRole("button", { name: "写真のページを公開する" }).click();
    const link = await gm.page.getByLabel("写真のページ", { exact: true }).inputValue();
    const visitor = await newPerson(browser, "見る人");
    try {
      await visitor.page.goto(link);
      await expect(visitor.page.getByRole("heading", { name: "みんなの写真" })).toBeVisible();
      await expect(visitor.page.getByRole("listitem").filter({ hasText: "アリス" })).toHaveCount(3);
      await gm.page.getByRole("button", { name: "ページを消す" }).click();
      await expect(gm.page.getByRole("button", { name: "写真のページを公開する" })).toBeVisible();
      await visitor.page.reload();
      await expect(visitor.page.getByText("このページは無いか、公開が終わりました")).toBeVisible();
    } finally {
      await closeAll([visitor]);
    }
    await gm.page.getByRole("button", { name: "閉じる" }).click();
    // GM はロビーに戻せる
    await expect(gm.page.getByRole("button", { name: "ロビーに戻る" })).toBeVisible();
    await expect(alice.page.getByText("GM がロビーに戻すのを待っています")).toBeVisible();
  } finally {
    await closeAll([gm, ...players]);
  }
});

async function playRound(
  gm: Person,
  players: Person[],
  round: number,
  admin?: Person,
): Promise<void> {
  const label = `ROUND ${round} / ${ROUNDS}`;
  // GM：偽のカメラでお題を撮る
  await expect(gm.page.getByText(label)).toBeVisible();
  await gmShoot(gm);
  await gmBeginHunt(gm);

  // プレイヤー：ヒント（e2e の決まった文）が出て、撮って確かめて提出する
  for (const p of players) {
    await expect(p.page.getByText("e2e hint 1", { exact: false })).toBeVisible();
    await playerSubmit(p);
  }
  // 最後に出した人も、締め切りまでの猶予の間に撮り直して差し替えられる
  const last = players.at(-1);
  if (round === 1 && last) await playerResubmit(last);
  // 全員が出したので、猶予のあと、プレイヤーは GM が選ぶのを待つ
  for (const p of players)
    await expect(p.page.getByText("みんなの写真")).toBeVisible({ timeout: CLOSED_TIMEOUT_MS });

  // GM：全員が出したので時間を待たずに選ぶ画面へ。上位を選んで決定する
  await focus(gm);
  await expect(gm.page.getByText("お題に近い写真を選ぶ（最大 3 枚）")).toBeVisible();
  const photos = gm.page.locator("button[aria-pressed]:not(.sh-tie)");
  await expect(photos).toHaveCount(players.length);
  // 写真のハッシュが shutter のときと合う（保管先への PUT と GET を通った）ので、どれも有効
  for (let i = 0; i < players.length; i++) await expect(photos.nth(i)).toBeEnabled();
  await expect(gm.page.getByText("無効")).toHaveCount(0);
  for (let i = 0; i < players.length; i++) await photos.nth(i).click();
  await gm.page.getByRole("button", { name: /枚で決定/ }).click();

  // 結果：全員にラウンドの結果が出る
  for (const p of [gm, ...players]) {
    await expect(p.page.getByText(`ラウンド ${round} の結果`)).toBeVisible();
  }
  await (admin ?? gm).page
    .getByRole("button", { name: !admin && round === ROUNDS ? "最終結果へ" : "次のラウンドへ" })
    .click();
}

/**
 * 待つ理由が無くなってから（抜けた人が通信なしになり、残りの全員が出してから）GM が選ぶ画面に進むまでの猶予。
 * 全員が出してから CLOSING_GRACE_MS の猶予があり、GM の判定は 1 秒ごとで、出したことは 1 往復で届くので、時間切れ（3 分）を待っていればこれを大きく超える。
 */
const PICK_SLACK_MS = CLOSING_GRACE_MS + 15_000;

// 抜け方は 2 通り：タブを閉じる（pagehide で away が届く）と、黙って途切れる（ping が止まり、GM が 20 秒で away にする）。
const drops: { name: string; drop(p: Person): Promise<void> }[] = [
  { name: "タブを閉じた", drop: (p) => p.page.close({ runBeforeUnload: true }) },
  {
    name: "通信が黙って途切れた",
    // 接続は残したまま、ページのタイマー（ping など）をすべて止める
    drop: (p) =>
      p.page.evaluate(() => {
        const last = window.setInterval(() => {}, 1e9);
        for (let id = 0; id <= last; id++) clearInterval(id);
      }),
  },
];

for (const { name, drop } of drops) {
  test(`ゲームの途中で${name}人は待たず、残りの全員が出せばターンは時間前に終わる`, async ({
    browser,
  }) => {
    const gm = await newPerson(browser, "ジーエム");
    const alice = await newPerson(browser, "アリス");
    const bob = await newPerson(browser, "ボブ");
    const carol = await newPerson(browser, "キャロル");
    const players = [alice, bob];
    try {
      const code = await createRoom(gm);
      for (const p of [alice, bob, carol]) await joinByCode(p, code);
      await expectLobbyCount(gm, 4);
      await gm.page.getByRole("button", { name: "ゲームを始める" }).click();

      await gmShoot(gm);

      await gmBeginHunt(gm);
      await expect(carol.page.getByText("e2e hint 1", { exact: false })).toBeVisible();

      // キャロルはプレイヤーのターンの途中で抜ける
      await drop(carol);
      const droppedAt = Date.now();

      for (const p of players) await playerSubmit(p);
      const submittedAt = Date.now();
      // GM の一覧ではキャロルが「通信なし」になり、残りの 2 人が出したので時間（3 分）を待たずに選ぶ画面へ
      await focus(gm);
      await expect(gm.page.getByText("お題に近い写真を選ぶ（最大 3 枚）")).toBeVisible({
        timeout: PRESENCE_TIMEOUT_MS + 40_000,
      });
      // 待つのは「キャロルが通信なしになる（抜けてから PRESENCE_TIMEOUT_MS）」と「残りの全員が出す」の遅い方まで。
      // 2 人が撮って出すまでの時間はブラウザの操作の速さで決まり、負荷の高い macOS のランナーの WebKit では
      // 1 回のクリックに 10 秒以上かかることもあるので、ターンの始まりからの時間では測らない。
      const waitedFor = Math.max(droppedAt + PRESENCE_TIMEOUT_MS, submittedAt);
      expect(Date.now() - waitedFor).toBeLessThan(PICK_SLACK_MS);
      await expect(gm.page.locator("button[aria-pressed]:not(.sh-tie)")).toHaveCount(
        players.length,
      );
      // 出さなかった人の枠にもキャロルは出ない
      await expect(gm.page.getByText("キャロル")).toHaveCount(0);
      for (const p of players) await expect(p.page.getByText("みんなの写真")).toBeVisible();
    } finally {
      await closeAll([gm, alice, bob, carol]);
    }
  });
}

test("誰も出さないまま時間切れになっても、エラーを出して結果へ進める", async ({ browser }) => {
  // 制限時間は毎回 3 分で固定なので、時間切れまで待つ分だけ長くする
  test.setTimeout(330_000);
  const gm = await newPerson(browser, "ジーエム");
  const alice = await newPerson(browser, "アリス");
  const bob = await newPerson(browser, "ボブ");
  try {
    const code = await createRoom(gm);
    for (const p of [alice, bob]) await joinByCode(p, code);
    await expectLobbyCount(gm, 3);
    await gm.page.getByRole("button", { name: "ゲームを始める" }).click();
    await gmShoot(gm);
    await gmBeginHunt(gm);
    await expect(alice.page.getByText("e2e hint 1", { exact: false })).toBeVisible();

    // 制限時間（3 分）が過ぎると、GM とプレイヤーに「誰も提出しませんでした」が出る
    for (const p of [gm, alice, bob]) {
      await expect(p.page.getByRole("alert")).toHaveText("誰も提出しませんでした", {
        timeout: 210_000,
      });
    }
    await gm.page.getByRole("button", { name: "結果へ" }).click();
    for (const p of [gm, alice, bob])
      await expect(p.page.getByText("ラウンド 1 の結果")).toBeVisible();
  } finally {
    await closeAll([gm, alice, bob]);
  }
});

test("GMを渡して管理専任になり、人数に入らずゲームを開始できる", async ({ browser }) => {
  const admin = await newPerson(browser, "管理PC");
  const gm = await newPerson(browser, "新GM");
  const a = await newPerson(browser, "参加A");
  const b = await newPerson(browser, "参加B");
  try {
    const code = await createRoom(admin, "admin");
    for (const p of [gm, a, b]) await joinByLink(p, code);
    await expectLobbyCount(admin, 3);
    await admin.page.getByRole("button", { name: "ゲームマスターを選ぶ", exact: true }).click();
    await admin.page.getByRole("dialog").getByRole("radio", { name: "新GM", exact: true }).check();
    await admin.page.getByRole("button", { name: "新GM に GM を渡す", exact: true }).click();
    await expect(admin.page.getByRole("heading", { name: "管理者", exact: true })).toBeVisible({
      timeout: 90000,
    });
    await expectLobbyCount(gm, 3);
    await admin.page.reload();
    await expect(admin.page.getByRole("heading", { name: "管理者", exact: true })).toBeVisible();
    await admin.page.getByRole("button", { name: "ゲームを始める" }).click();
    await expect(gm.page.getByText("ROUND 1 / 3")).toBeVisible();
    await expect(admin.page.locator("video")).toHaveCount(0);
    for (let round = 1; round <= ROUNDS; round++) await playRound(gm, [a, b], round, admin);
    await expect(gm.page.getByRole("heading", { name: "最終結果" })).toBeVisible();
    await admin.page.getByRole("button", { name: "ロビーへ戻す" }).click();
    await expectLobbyCount(gm, 3);
  } finally {
    await closeAll([admin, gm, a, b]);
  }
});
