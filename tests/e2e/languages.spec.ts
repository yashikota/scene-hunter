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
} from "./helpers";

// 言語の違う人が混ざった部屋。画面の言語は人ごとに選べ、ヒントはゲーム開始時の全員の言語で作られ、
// 各自は自分の言語のヒントだけを見る（e2e のヒントは、2 つ目からの言語に「[言語] 」が付く）。

test("ロビーで英語を選んだ人は英語の画面と英語のヒント、日本語の人は日本語のヒントを見る", async ({
  browser,
}) => {
  const gm = await newPerson(browser, "ジーエム");
  const alice = await newPerson(browser, "アリス");
  const bob = await newPerson(browser, "ボブ");
  try {
    const code = await createRoom(gm);
    await joinByCode(alice, code);
    await joinByLink(bob, code);
    await expectLobbyCount(gm, 3);

    // ボブだけ英語に切り替える。部屋のほかの人の画面は日本語のまま。
    await bob.page.getByRole("combobox", { name: "言語" }).selectOption("en");
    await expect(bob.page.getByText("Waiting for the GM to start")).toBeVisible();
    await expect(alice.page.getByText("GM の開始を待っています")).toBeVisible();

    await gm.page.getByRole("button", { name: "ゲームを始める" }).click();
    await gmShoot(gm);
    await gmBeginHunt(gm);

    await expect(bob.page.getByText("[en] e2e hint 1", { exact: false })).toBeVisible();
    await expect(alice.page.getByText("e2e hint 1", { exact: false })).toBeVisible();
    await expect(alice.page.getByText("[en]", { exact: false })).toHaveCount(0);
    // ゲーム中は言語を変えられない（ロビーの言語の選択は出ない）。
    await expect(bob.page.getByRole("combobox", { name: "Language" })).toHaveCount(0);
  } finally {
    await closeAll([gm, alice, bob]);
  }
});
