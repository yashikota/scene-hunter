import { expect, test } from "@playwright/test";
import {
  closeAll,
  createRoom,
  expectLobbyCount,
  gmBeginHunt,
  gmShoot,
  joinByCode,
  joinByLink,
  newPerson,
  playerSubmit,
  type Person,
} from "./helpers";

// 1 ゲーム（3 ラウンド）を最後まで遊ぶ。GM と 2 人のプレイヤーがそれぞれ別のブラウザで、
// 手元の moq-relay を通してやり取りする。全員が提出するとターンは時間を待たずに終わる。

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
  // 全員が出したので、プレイヤーは GM が選ぶのを待つ
  for (const p of players) await expect(p.page.getByText("みんなの写真")).toBeVisible();

  // GM：全員が出したので時間を待たずに選ぶ画面へ。上位を選んで決定する
  await expect(gm.page.getByText("お題に近い写真を選ぶ（最大 3 枚）")).toBeVisible();
  const photos = gm.page.locator("button[aria-pressed]");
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

// 抜け方は 2 通り：タブを閉じる（pagehide で away が届く）と、黙って途切れる（ping が止まり、GM が 20 秒で away にする）。
const drops: { name: string; drop(p: Person): Promise<void> }[] = [
  { name: "タブを閉じた", drop: (p) => p.page.close({ runBeforeUnload: true }) },
  {
    name: "通信が黙って途切れた",
    // 接続は残したまま、ページのタイマー（ping など）をすべて止める
    drop: (p) =>
      p.page.evaluate(() => {
        const last = setInterval(() => {}, 1e9) as unknown as number;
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
      const turnStart = Date.now();

      // キャロルはプレイヤーのターンの途中で抜ける
      await drop(carol);

      for (const p of players) await playerSubmit(p);
      // GM の一覧ではキャロルが「通信なし」になり、残りの 2 人が出したので時間（3 分）を待たずに選ぶ画面へ
      await expect(gm.page.getByText("お題に近い写真を選ぶ（最大 3 枚）")).toBeVisible({
        timeout: 40_000,
      });
      expect(Date.now() - turnStart).toBeLessThan(55_000);
      await expect(gm.page.locator("button[aria-pressed]")).toHaveCount(players.length);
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
