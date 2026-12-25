import * as v from "valibot";
import { AlbumPageRefSchema, type PublishAlbum } from "../../shared/album";
import { parseJson } from "../../shared/guards";
import type { PlayerView } from "../game/playerView";
import { m } from "../paraglide/messages";
import { albumKey } from "../storageKeys";

// 終わった後に写真を保存できるよう、GM から届いた結果をラウンドごとに覚えておく（1 部屋に直近の 1 ゲームぶん）。
// 覚えるのは写真の URL と名前だけで、写真そのものは保存するときに取りに行く。
// サーバーに聞かず、画面に出た結果だけを使う：まだ発表していないお題や、無効の写真が混ざらないように。

const AlbumRoundSchema = v.object({
  round: v.number(),
  topicUrl: v.string(),
  photos: v.array(
    v.object({
      label: v.string(),
      url: v.string(),
      /** 選ばれた写真の順位。選ばれなかった、またはまだ発表していなければ null。 */
      rank: v.nullable(v.number()),
      mine: v.boolean(),
    }),
  ),
});
const AlbumSchema = v.object({
  gameId: v.string(),
  rounds: v.array(AlbumRoundSchema),
  /** GM が公開した写真のページ。公開していなければ無い。 */
  page: v.optional(AlbumPageRefSchema),
});
export type Album = v.InferOutput<typeof AlbumSchema>;

/**
 * 今の画面の結果をアルバムに足す（同じラウンドは入れ替える）。結果が出ていなければ、そのまま返す。
 * 別のゲームの結果が届いたら、前のゲームのものは捨てる。
 */
export function recordResults(
  album: Album | null,
  view: Pick<PlayerView, "gameId" | "round" | "results" | "ranking" | "players">,
  mePid: string,
): Album | null {
  const { gameId, round, results } = view;
  if (gameId === null || results === null) return album;
  const scores = view.ranking?.round === round ? view.ranking.scores : [];
  const entry = {
    round,
    topicUrl: results.gmPhotoUrl,
    photos: results.photos
      .filter((p) => p.valid)
      .map((p) => ({
        label: view.players.find((x) => x.pid === p.pid)?.label ?? "",
        url: p.url,
        rank: scores.find((s) => s.pid === p.pid)?.rank ?? null,
        mine: p.pid === mePid,
      })),
  };
  const same = album?.gameId === gameId ? album : null;
  return {
    ...same,
    gameId,
    rounds: [...(same?.rounds ?? []).filter((r) => r.round !== round), entry].toSorted(
      (a, b) => a.round - b.round,
    ),
  };
}

/** 無い、または壊れていれば null。 */
export function loadAlbum(code: string): Album | null {
  try {
    const raw = sessionStorage.getItem(albumKey(code));
    const parsed = v.safeParse(AlbumSchema, raw === null ? null : parseJson(raw));
    return parsed.success ? parsed.output : null;
  } catch {
    return null;
  }
}

export function saveAlbum(code: string, album: Album): void {
  try {
    sessionStorage.setItem(albumKey(code), JSON.stringify(album));
  } catch {
    // 覚えられなくても、再読み込みするまでは画面の側が持っている。
  }
}

export function clearAlbum(code: string): void {
  try {
    sessionStorage.removeItem(albumKey(code));
  } catch {
    // 消せなくても、URL は半日で切れる。
  }
}

export interface AlbumPhoto {
  url: string;
  fileName: string;
}

/**
 * 一度に保存する枚数の目安。100 人の部屋で全員が全部の写真（数百枚、数百 MB）を取りに行くと、
 * 会場の回線が詰まり、スマホのメモリも足りなくなる。超えたら、お題・選ばれた写真・自分の写真だけにする。
 */
export const MAX_ALBUM_PHOTOS = 60;

/** ファイル名に使えない文字を置き換える。 */
const safeName = (s: string): string => s.replaceAll(/[\\/:*?"<>|\p{Cc}]/gu, "_").trim();

/** 保存や公開をする写真を、枚数に合わせて選び、ラウンドごとに順位の順に並べる。 */
function selectRounds(album: Album): { rounds: Album["rounds"]; trimmed: boolean } {
  const count = album.rounds.reduce((n, r) => n + r.photos.length + (r.topicUrl ? 1 : 0), 0);
  const trimmed = count > MAX_ALBUM_PHOTOS;
  const rounds = album.rounds.map((r) => ({
    ...r,
    photos: r.photos
      .filter((p) => !trimmed || p.mine || p.rank !== null)
      .toSorted((a, b) => (a.rank ?? MAX_ALBUM_PHOTOS) - (b.rank ?? MAX_ALBUM_PHOTOS)),
  }));
  return { rounds, trimmed };
}

/** 保存する写真に、中身の分かるファイル名（R1_1 位_名前.jpg など）を付ける。 */
export function albumPhotos(album: Album): { photos: AlbumPhoto[]; trimmed: boolean } {
  const { rounds, trimmed } = selectRounds(album);
  const used = new Set<string>();
  const named = (url: string, parts: string[]): AlbumPhoto => {
    const base = safeName(parts.filter(Boolean).join("_"));
    let unique = base;
    for (let n = 2; used.has(unique); n++) unique = `${base}_${n}`;
    used.add(unique);
    return { url, fileName: `${unique}.jpg` };
  };
  const photos = rounds.flatMap((r) => [
    ...(r.topicUrl ? [named(r.topicUrl, [`R${r.round}`, m.topic_label()])] : []),
    ...r.photos.map((p) =>
      named(p.url, [`R${r.round}`, p.rank === null ? "" : m.rank_label({ rank: p.rank }), p.label]),
    ),
  ]);
  return { photos, trimmed };
}

/** 写真の URL（署名付き。e2e では手元の置き場）の中の、アップロードしたときのキー。無ければ null。 */
function photoKeyIn(url: string): string | null {
  return /rooms\/\d{6}\/[^/]+\/\d+\/[^/?&]+\.jpg/.exec(decodeURIComponent(url))?.[0] ?? null;
}

/** 写真のページの公開をサーバーに頼む本文。 */
export function publishInput(album: Album): PublishAlbum {
  return {
    gameId: album.gameId,
    rounds: selectRounds(album).rounds.map((r) => ({
      round: r.round,
      topicKey: photoKeyIn(r.topicUrl),
      photos: r.photos.flatMap((p) => {
        const key = photoKeyIn(p.url);
        return key ? [{ key, name: p.label, rank: p.rank }] : [];
      }),
    })),
  };
}
