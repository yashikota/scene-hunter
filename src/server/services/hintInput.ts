import { uniqueLocales, type Locale } from "../../shared/locales";
import { MAX_PHOTO_BYTES, parsePhotoKey } from "../presign";
import { authorize, NotFoundError } from "./rooms";
import type { RoomDeps } from "./rooms";
import type { PhotoReader } from "../storage";

/** 回数制限を超えた（429）。 */
export class RateLimitedError extends Error {}
/** 写真が大きすぎる（413）。 */
export class PayloadTooLargeError extends Error {}

export interface HintInputDeps extends Pick<RoomDeps, "store" | "hmacSecret" | "now"> {
  photos: PhotoReader;
  /** 回数制限。キーごとに数え、超えていれば false。 */
  allow(key: string): Promise<boolean>;
}

/** ヒントを作る言語の一覧（先頭がもとの言語）。頼まれなければ部屋の言語だけ。 */
export function hintLocales(
  requested: readonly Locale[] | undefined,
  roomLocale: Locale,
): Locale[] {
  return uniqueLocales(requested?.length ? requested : [roomLocale]);
}

/**
 * ヒントの依頼を確かめ、AI に渡す写真と言語の一覧を返す。
 * - いまの GM だけが頼める（authorize）
 * - AI は高いので、部屋ごとに加えて IP ごとにも数える（部屋を次々に作ってヒントを呼ぶのを抑える）
 * - 写真は、この部屋の GM 本人が上げたものだけ
 */
export async function loadHintInput(
  d: HintInputDeps,
  token: string,
  code: string,
  ip: string,
  input: { key: string; locales?: readonly Locale[] | undefined },
): Promise<{ image: Uint8Array; locales: Locale[] }> {
  const { rec } = await authorize(d, token, "gm", code);
  if (!(await d.allow(code)) || !(await d.allow(`ip:${ip}`))) throw new RateLimitedError();
  const parsed = parsePhotoKey(input.key);
  if (!parsed || parsed.code !== code || parsed.pid !== rec.gmPid) {
    throw new RangeError("invalid photo key");
  }
  const obj = await d.photos.get(input.key);
  if (!obj) throw new NotFoundError("photo not found");
  if (obj.size > MAX_PHOTO_BYTES) throw new PayloadTooLargeError("photo too large");
  return {
    image: new Uint8Array(await obj.arrayBuffer()),
    locales: hintLocales(input.locales, rec.locale),
  };
}
