import * as v from "valibot";

// ゲームの後に GM が公開する写真のページ（/a/{id}）で、画面とサーバーがやり取りする形。

/** 1 ページに載せる写真の上限（お題も数える）。R2 の写しを 1 リクエストで作りきれる数にする。 */
export const MAX_PAGE_PHOTOS = 100;

/** ページの番号（推測できない 32 桁の 16 進数）。 */
export const ALBUM_ID_RE = /^[0-9a-f]{32}$/;

const round = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(10));
const rank = v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1)));
/** 同じ名前の人には「 (2)」が付くので、名前の上限より長めに取る。 */
const name = v.pipe(v.string(), v.maxLength(40));

/** GM が公開を頼むときの本文。写真はアップロードしたときのキーで指す。 */
export const PublishAlbumSchema = v.object({
  gameId: v.string(),
  rounds: v.pipe(
    v.array(
      v.object({
        round,
        topicKey: v.nullable(v.string()),
        photos: v.array(v.object({ key: v.string(), name, rank })),
      }),
    ),
    v.maxLength(10),
  ),
});
export type PublishAlbum = v.InferOutput<typeof PublishAlbumSchema>;

export const AlbumPageRefSchema = v.object({
  id: v.pipe(v.string(), v.regex(ALBUM_ID_RE)),
  /** ページが消える時刻（ミリ秒）。 */
  expiresAt: v.number(),
});
export type AlbumPageRef = v.InferOutput<typeof AlbumPageRefSchema>;

/** 公開したページの中身。写真は期限つきの URL で渡す。 */
export const AlbumPageSchema = v.object({
  expiresAt: v.number(),
  rounds: v.array(
    v.object({
      round: v.number(),
      topicUrl: v.nullable(v.string()),
      photos: v.array(v.object({ url: v.string(), name: v.string(), rank })),
    }),
  ),
});
export type AlbumPage = v.InferOutput<typeof AlbumPageSchema>;
