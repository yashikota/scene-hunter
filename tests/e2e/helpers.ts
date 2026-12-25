import {
  devices,
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import type { HostRole } from "../../src/shared/cert";
import { CLOSING_GRACE_MS } from "../../src/shared/scoring";

// e2e テストの共通の操作。1 人 = 1 つのブラウザコンテキスト（鍵と sessionStorage を分ける）。

export interface Person {
  name: string;
  context: BrowserContext;
  page: Page;
}

/**
 * 1 人分のブラウザを開く。プロジェクトの metadata.device が android のときはスマホとして開くが、
 * pc を true にすると、端末の種類で役割が決まる場面（PC は管理者）のために常に PC として開く。
 */
export async function newPerson(
  browser: Browser,
  name: string,
  { pc = false }: { pc?: boolean } = {},
): Promise<Person> {
  const context = await browser.newContext({
    ...(test.info().project.metadata.device === "android" && !pc ? devices["Pixel 7"] : {}),
    locale: "ja-JP",
    // Firefox はカメラの許可を設定（firefoxUserPrefs）で与える
    permissions: browser.browserType().name() === "firefox" ? [] : ["camera"],
  });
  // 失敗したときに原因を読めるよう、コンソールと WebTransport の開閉を時刻つきで残す（diagnostics を参照）
  await context.addInitScript(() => {
    if (typeof globalThis.WebTransport !== "function") return;
    const Native = globalThis.WebTransport;
    let n = 0;
    globalThis.WebTransport = class extends Native {
      constructor(url: string | URL, options?: WebTransportOptions) {
        super(url, options);
        const id = ++n;
        console.debug(`[wt ${id}] new ${String(url).split("?")[0]}`);
        this.ready.then(
          () => console.debug(`[wt ${id}] ready`),
          (e: unknown) => console.debug(`[wt ${id}] ready failed ${String(e)}`),
        );
        this.closed.then(
          (c) => console.debug(`[wt ${id}] closed ${c.closeCode} ${c.reason}`),
          (e: unknown) => console.debug(`[wt ${id}] closed with error ${String(e)}`),
        );
      }
    };
  });
  const page = await context.newPage();
  const log: string[] = [];
  const t0 = Date.now();
  page.on("console", (m) => log.push(`${Date.now() - t0}ms ${m.type()} ${m.text()}`));
  page.on("pageerror", (e) => log.push(`${Date.now() - t0}ms pageerror ${e.message}`));
  diagnostics.set(name, { page, log, text: "" });
  return { name, context, page };
}

/** 1 人ごとのコンソールの記録と、閉じる直前の画面の文字。失敗したテストのあとにだけ出す。 */
const diagnostics = new Map<string, { page: Page; log: string[]; text: string }>();

test.beforeEach(() => diagnostics.clear());

test.afterEach(() => {
  const info = test.info();
  if (info.status === info.expectedStatus) return;
  for (const [name, d] of diagnostics) {
    console.log(
      `[e2e] ${name} ${d.page.url()}\n--- screen ---\n${d.text.slice(0, 1500)}\n--- console (last 60) ---\n${d.log.slice(-60).join("\n")}`,
    );
  }
});

export async function closeAll(people: Person[]): Promise<void> {
  // テストの本体が失敗していても finally で閉じるので、閉じる前に画面の文字を残しておく
  for (const p of people) {
    const d = diagnostics.get(p.name);
    if (d) d.text = await p.page.innerText("body", { timeout: 2000 }).catch(() => "?");
  }
  await Promise.all(people.map((p) => p.context.close().catch(() => {})));
}

/**
 * その人の画面を前に出す（本物の端末では、操作したり進むのを待ったりしている人は自分の画面を見ている）。
 * Playwright の WebKit は 1 つのブラウザで人ごとの窓を開くので、後から開いた窓の裏に回った画面は
 * タイマーが止まることがある（macOS のランナーで GM の画面の判定が数分止まった）。
 */
export async function focus(p: Person): Promise<void> {
  await p.page.bringToFront();
}

/** 部屋の番号を URL（/r/{code}）から取り出す。 */
export function roomCode(page: Page): string {
  const m = /\/r\/(\d{6})/.exec(page.url());
  if (!m?.[1]) throw new Error(`not in a room: ${page.url()}`);
  return m[1];
}

/** トップから部屋を作り、GM のロビーまで進む。部屋の番号を返す。 */
export async function createRoom(gm: Person, role: HostRole = "gm"): Promise<string> {
  const { page } = gm;
  await focus(gm);
  await page.goto("/");
  await page.getByRole("button", { name: "部屋を作る" }).click();
  await page.getByPlaceholder("名前").fill(gm.name);
  await page.getByRole("button", { name: "部屋を作る" }).click();
  const roleButton = page.getByRole("button", {
    name: /^(管理者になる（ゲーム参加不可）|ゲームマスターになる)$/,
  });
  const nextLabel = role === "gm" ? "管理者になる（ゲーム参加不可）" : "ゲームマスターになる";
  await expect(roleButton).toBeVisible();
  if ((await roleButton.innerText()) !== nextLabel) await roleButton.click();
  await expect(roleButton).toHaveText(nextLabel);
  await page.waitForURL(/\/r\/\d{6}$/);
  return roomCode(page);
}

/** 名前の入力からプレイヤーのロビーまで進む（番号は確かめ済みであること）。 */
async function enterName(p: Person): Promise<void> {
  await p.page.getByPlaceholder("名前").fill(p.name);
  await p.page.getByRole("button", { name: "部屋に入る" }).click();
  await expect(p.page.getByText("GM の開始を待っています")).toBeVisible();
}

/** トップで番号を打って入る。 */
export async function joinByCode(p: Person, code: string): Promise<void> {
  await focus(p);
  await p.page.goto("/");
  await p.page.getByPlaceholder("部屋の番号").fill(code);
  await p.page.getByRole("button", { name: "部屋に入る" }).click();
  await enterName(p);
}

/** 共有リンク（/r/{code}）から入る。番号の確かめは自動で進む。 */
export async function joinByLink(p: Person, code: string): Promise<void> {
  await focus(p);
  await p.page.goto(`/r/${code}`);
  await enterName(p);
}

/** GM のロビーの参加者の人数（GM を含む）が n になるまで待つ。 */
export async function expectLobbyCount(gm: Person, n: number): Promise<void> {
  await focus(gm);
  await expect(gm.page.getByText(`${n} 人`, { exact: true })).toBeVisible();
}

/** GM：偽のカメラでお題を撮り、確かめてお題にする。 */
export async function gmShoot(gm: Person): Promise<void> {
  await focus(gm);
  const shoot = gm.page.getByRole("button", { name: "この場で撮影する" });
  await expect(shoot).toBeEnabled();
  await shoot.click();
  await gm.page.getByRole("button", { name: "この写真をお題にする" }).click();
}

/** GM：ヒントができたら「探しに行く」を押して、プレイヤーのターンを始める。 */
export async function gmBeginHunt(gm: Person): Promise<void> {
  await focus(gm);
  await gm.page.getByRole("button", { name: "探しに行く！" }).click();
}

/** 全員が提出してから、締め切りの猶予を挟んで次の画面に進むまで待つ時間。 */
export const CLOSED_TIMEOUT_MS = CLOSING_GRACE_MS + 30_000;

/** プレイヤー：提出した後に撮り直して、写真を差し替える（全員が提出した後の猶予の間でもできる）。 */
export async function playerResubmit(p: Person): Promise<void> {
  await focus(p);
  await p.page.getByRole("button", { name: "撮り直して差し替える" }).click();
  const shutter = p.page.getByRole("button", { name: "撮影する", exact: true });
  await expect(shutter).toBeEnabled();
  await shutter.click();
  await p.page.getByRole("button", { name: /^この写真に差し替える/ }).click();
  await expect(p.page.getByText("あと 1 回できます")).toBeVisible();
}

/** プレイヤー：撮って、確かめて提出する。撮影の画面を離れるまで待つ。 */
export async function playerSubmit(p: Person): Promise<void> {
  await focus(p);
  const shutter = p.page.getByRole("button", { name: "撮影する", exact: true });
  await expect(shutter).toBeEnabled();
  await shutter.click();
  const submit = p.page.getByRole("button", { name: "この写真で提出" });
  await submit.click();
  await expect(submit).toBeHidden();
}
