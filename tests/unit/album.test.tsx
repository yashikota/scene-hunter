// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { initialView, type PlayerView } from "../../src/client/game/playerView";
import { m } from "../../src/client/paraglide/messages";
import { setLocale } from "../../src/client/paraglide/runtime";
import {
  albumPhotos,
  clearAlbum,
  loadAlbum,
  publishInput,
  MAX_ALBUM_PHOTOS,
  recordResults,
  type Album,
} from "../../src/client/photo/album";
import { fetchPhotos, sharePhotos } from "../../src/client/photo/save";
import { useRoomPhotos } from "../../src/client/photo/useRoomPhotos";
import type { AlbumPage as Page } from "../../src/shared/album";
import { AlbumPage } from "../../src/client/screens/AlbumPage";
import { SavePhotosButton } from "../../src/client/screens/SavePhotos";

const CODE = "482913";

beforeEach(() => {
  void setLocale("ja", { reload: false });
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const player = (pid: string, label: string) => ({
  pid,
  label,
  total: 0,
  rank: null,
  away: false,
  left: false,
});
const score = (pid: string, rank: 1 | 2 | 3 | null) => ({
  pid,
  rank,
  tMs: 1000,
  multiplier: 1,
  points: 0,
  bonus: 0,
  streak: 0,
});

/** round の結果が出た画面。a が 2 位、b が 1 位、c は無効。 */
const revealed = (round: number, gameId = "g1"): PlayerView => ({
  ...initialView(),
  phase: "reveal",
  gameId,
  round,
  players: [player("a", "はるか"), player("b", "そう/た"), player("c", "みお")],
  results: {
    gmPhotoUrl: `u:${round}:gm`,
    photos: [
      { pid: "a", url: `u:${round}:a`, valid: true },
      { pid: "b", url: `u:${round}:b`, valid: true },
      { pid: "c", url: `u:${round}:c`, valid: false },
    ],
  },
  ranking: { round, scores: [score("a", 2), score("b", 1), score("c", null)], totals: [] },
});

const names = (album: Album | null) =>
  album ? albumPhotos(album).photos.map((p) => p.fileName) : [];

describe("アルバム", () => {
  it("ラウンドごとにお題と順位の順に並べ、無効の写真は入れない", () => {
    const album = recordResults(recordResults(null, revealed(2), "a"), revealed(1), "a");
    expect(names(album)).toEqual([
      "R1_お題.jpg",
      "R1_1 位_そう_た.jpg",
      "R1_2 位_はるか.jpg",
      "R2_お題.jpg",
      "R2_1 位_そう_た.jpg",
      "R2_2 位_はるか.jpg",
    ]);
  });

  it("発表の前の結果には順位を付けず、発表されたら同じラウンドを入れ替える", () => {
    // 前のラウンドの ranking が残っている
    const picking = { ...revealed(2), ranking: revealed(1).ranking };
    const before = recordResults(null, picking, "a");
    expect(names(before)).toEqual(["R2_お題.jpg", "R2_はるか.jpg", "R2_そう_た.jpg"]);
    expect(names(recordResults(before, revealed(2), "a"))).toHaveLength(3);
    expect(names(recordResults(before, revealed(2), "a"))[1]).toBe("R2_1 位_そう_た.jpg");
  });

  it("結果の無い画面では変えず、別のゲームの結果が出たら前のゲームを捨てる", () => {
    const album = recordResults(null, revealed(1), "a");
    expect(recordResults(album, { ...revealed(2), results: null }, "a")).toBe(album);
    expect(recordResults(album, revealed(1, "g2"), "a")).toMatchObject({
      gameId: "g2",
      rounds: [{ round: 1 }],
    });
  });

  it("枚数が多ければ、お題・選ばれた写真・自分の写真だけにする", () => {
    const many: Album = {
      gameId: "g",
      rounds: [
        {
          round: 1,
          topicUrl: "u:gm",
          photos: Array.from({ length: MAX_ALBUM_PHOTOS }, (_, i) => ({
            label: `p${i}`,
            url: `u:${i}`,
            rank: i === 7 ? 1 : null,
            mine: i === 9,
          })),
        },
      ],
    };
    expect(albumPhotos(many).trimmed).toBe(true);
    expect(names(many)).toEqual(["R1_お題.jpg", "R1_1 位_p7.jpg", "R1_p9.jpg"]);
  });

  it("ファイル名に使えない文字を直して同じ名前になったら、番号で分ける", () => {
    const photo = (label: string) => ({ label, url: label, rank: null, mine: false });
    expect(
      names({
        gameId: "g",
        rounds: [{ round: 1, topicUrl: "", photos: [photo("a/b"), photo("a:b")] }],
      }),
    ).toEqual(["R1_a_b.jpg", "R1_a_b_2.jpg"]);
  });

  it("ロビーに戻っても、再読み込みしても残り、消せる", () => {
    const Probe = ({ view }: { view: PlayerView }) => (
      <output>
        {
          names(useRoomPhotos(CODE, { role: "player", view, me: { pid: "a" } })?.album ?? null)
            .length
        }
      </output>
    );
    const { rerender, unmount } = render(<Probe view={revealed(1)} />);
    rerender(<Probe view={{ ...initialView(), phase: "lobby" }} />);
    expect(screen.getByRole("status").textContent).toBe("3");
    unmount();
    render(<Probe view={initialView()} />);
    expect(screen.getByRole("status").textContent).toBe("3");
    clearAlbum(CODE);
    expect(loadAlbum(CODE)).toBeNull();
  });

  it("壊れた保存は無いものとして扱う", () => {
    sessionStorage.setItem(`sh:album:${CODE}`, '{"gameId":1}');
    expect(loadAlbum(CODE)).toBeNull();
  });
});

describe("写真の取得と共有", () => {
  it("失敗した写真は 1 回やり直し、だめなら抜いて、残りを順番どおりに返す", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const calls: string[] = [];
    vi.stubGlobal("fetch", (url: string) => {
      calls.push(url);
      const ok = url !== "bad" && (url !== "flaky" || calls.filter((c) => c === url).length > 1);
      return Promise.resolve(new Response(url, { status: ok ? 200 : 403 }));
    });
    const progress: number[] = [];
    const files = await fetchPhotos(
      ["flaky", "bad", "ok"].map((url) => ({ url, fileName: `${url}.jpg` })),
      new AbortController().signal,
      (n) => progress.push(n),
    );
    expect(files.map((f) => f.name)).toEqual(["flaky.jpg", "ok.jpg"]);
    expect(calls.filter((c) => c === "bad")).toHaveLength(2);
    expect(progress).toEqual([1, 2, 3]);
  });

  it("共有シートを閉じただけなら済んだとみなし、ブラウザに断られたら false", async () => {
    const share = vi.fn();
    vi.stubGlobal("navigator", { share });
    share.mockRejectedValueOnce(new DOMException("", "AbortError"));
    await expect(sharePhotos([])).resolves.toBe(true);
    share.mockRejectedValueOnce(new DOMException("", "NotAllowedError"));
    await expect(sharePhotos([])).resolves.toBe(false);
  });
});

describe("SavePhotosButton", () => {
  const album = () => {
    const a = recordResults(null, revealed(1), "a");
    if (!a) throw new Error("no album");
    return a;
  };
  const open = () => {
    render(<SavePhotosButton photos={{ album: album() }} name={CODE} />);
    fireEvent.click(screen.getByRole("button", { name: m.save_photos_button() }));
  };

  it("写真が無ければ出さない", () => {
    render(<SavePhotosButton photos={null} name={CODE} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("写真を集めてから、全部入りの ZIP をダウンロードする", async () => {
    vi.stubGlobal("fetch", (url: string) => Promise.resolve(new Response(url)));
    const zips: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => {
      if (b instanceof Blob) zips.push(b);
      return "blob:zip";
    });
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
    open();
    fireEvent.click(await screen.findByRole("button", { name: m.save_photos_zip() }));
    await waitFor(() => expect(saved).toEqual([`scene-hunter-${CODE}.zip`]));
    const text = await zips[0]!.text();
    for (const name of ["R1_お題.jpg", "R1_1 位_そう_た.jpg", "u:1:a"])
      expect(text).toContain(name);
  });

  it("1 枚も読み込めなければ、知らせてやり直せる", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("", { status: 403 })));
    open();
    expect((await screen.findByRole("alert")).textContent).toBe(
      m.save_photos_missing({ count: 3 }),
    );
    expect(screen.queryByRole("button", { name: m.save_photos_zip() })).toBeNull();
    vi.stubGlobal("fetch", (url: string) => Promise.resolve(new Response(url)));
    fireEvent.click(screen.getByRole("button", { name: m.hint_retry() }));
    expect(await screen.findByRole("button", { name: m.save_photos_zip() })).toBeTruthy();
  });

  it("GM だけが公開でき、公開した後はリンクと、消すボタンを出す", async () => {
    vi.stubGlobal("fetch", (url: string) => Promise.resolve(new Response(url)));
    const publishing = { publish: vi.fn(() => Promise.resolve()), unpublish: vi.fn() };
    const { rerender } = render(
      <SavePhotosButton photos={{ album: album(), publishing }} name={CODE} />,
    );
    fireEvent.click(screen.getByRole("button", { name: m.save_photos_button_gm() }));
    expect(await screen.findByText(m.album_publish_note())).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: m.album_publish_button() }));
    expect(publishing.publish).toHaveBeenCalledTimes(1);

    const id = "0123456789abcdef0123456789abcdef";
    const page = { id, expiresAt: Date.UTC(2027, 0, 1, 12) };
    rerender(<SavePhotosButton photos={{ album: { ...album(), page }, publishing }} name={CODE} />);
    expect(screen.getByDisplayValue(new RegExp(`/a/${id}$`))).toBeTruthy();
    publishing.unpublish.mockRejectedValueOnce(new Error("offline"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const remove = await screen.findByRole("button", { name: m.album_unpublish() });
    await waitFor(() => expect(remove.hasAttribute("disabled")).toBe(false));
    fireEvent.click(remove);
    expect((await screen.findByRole("alert")).textContent).toBe(m.error_failed());
  });
});

describe("公開の頼み", () => {
  it("署名付き URL から写真のキーを取り出す（e2e の置き場の URL も）", () => {
    const key = (file: string) => `rooms/${CODE}/g1/1/${file}-0123456789abcdef.jpg`;
    const input = publishInput({
      gameId: "g1",
      rounds: [
        {
          round: 1,
          topicUrl: `https://a.example/bucket/${key("gm")}?X-Amz-Expires=1`,
          photos: [
            {
              label: "はるか",
              url: `http://localhost/api/e2e/blob?m=GET&key=${encodeURIComponent(key("a"))}&size=0`,
              rank: 1,
              mine: false,
            },
          ],
        },
      ],
    });
    expect(input.rounds).toEqual([
      { round: 1, topicKey: key("gm"), photos: [{ key: key("a"), name: "はるか", rank: 1 }] },
    ]);
  });
});

describe("AlbumPage", () => {
  const page: Page = {
    expiresAt: Date.UTC(2027, 0, 1, 12),
    rounds: [{ round: 1, topicUrl: "u:gm", photos: [{ url: "u:a", name: "はるか", rank: 1 }] }],
  };
  const show = (load: () => Promise<Page | null>) =>
    render(<AlbumPage id="0123456789abcdef0123456789abcdef" load={load} onTop={() => {}} />);

  it("写真と順位と名前を出し、保存できる。検索には載せない", async () => {
    show(() => Promise.resolve(page));
    expect((await screen.findByRole("listitem")).textContent).toContain("はるか");
    expect(screen.getByText(m.rank_label({ rank: 1 }), { exact: false })).toBeTruthy();
    expect(screen.getByRole("button", { name: m.save_photos_button() })).toBeTruthy();
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex");
  });

  it("無いページは無いと伝え、読み込みの失敗はやり直せる", async () => {
    show(() => Promise.resolve(null));
    expect(await screen.findByText(m.album_gone())).toBeTruthy();
    cleanup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const load = vi.fn<() => Promise<Page | null>>().mockRejectedValueOnce(new Error("offline"));
    load.mockResolvedValue(page);
    show(load);
    fireEvent.click(await screen.findByRole("button", { name: m.hint_retry() }));
    expect(await screen.findByRole("listitem")).toBeTruthy();
  });
});
