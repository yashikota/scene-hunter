import * as v from "valibot";
import { parseJson } from "../../shared/guards";
import { GmStateSchema, type GmState } from "./gmMachine";

// GM がページを再読み込みしても同じラウンドを続けられるよう、状態と gm/{epoch} の続き番号を保存する。
// 保存先は差し替えられる（既定は localStorage）。保存できなくても（容量超過、ストレージ無効など）ゲームは止めない。

/** 保存先。localStorage と同じ形。 */
export type KeyValueStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** 既定の保存先。localStorage が無い、または触れない環境では null。 */
function defaultStorage(): KeyValueStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const keyOf = (room: string) => `sh:gm:${room}`;
const linkKey = (room: string) => `sh:gmlink:${room}`;

function read(storage: KeyValueStorage | null, key: string): unknown {
  try {
    const raw = storage?.getItem(key) ?? null;
    return raw === null ? null : parseJson(raw);
  } catch {
    return null;
  }
}

function write(storage: KeyValueStorage | null, key: string, value: unknown): void {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    // 再読み込みからの復元ができなくなるだけなので握りつぶす。
  }
}

function remove(storage: KeyValueStorage | null, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    // 消せなくても、次に GM になったときは gmPid の違いで使わない（epoch は大きめから始まるだけ）。
  }
}

export function saveGm(room: string, s: GmState, storage = defaultStorage()): void {
  write(storage, keyOf(room), s);
}

/** 無い、または壊れていれば null。 */
export function loadGm(room: string, storage = defaultStorage()): GmState | null {
  const parsed = v.safeParse(GmStateSchema, read(storage, keyOf(room)));
  return parsed.success ? parsed.output : null;
}

/** gm/{epoch} の epoch と、イベントとスナップショットそれぞれの最後の seq。GM の状態と一緒に保存する。 */
const LinkSchema = v.object({
  epoch: v.pipe(v.number(), v.integer()),
  eventSeq: v.pipe(v.number(), v.integer()),
  snapshotSeq: v.pipe(v.number(), v.integer()),
});
export type Link = v.InferOutput<typeof LinkSchema>;

/** 無い、または壊れていれば最初から。 */
export function loadLink(room: string, storage = defaultStorage()): Link {
  const parsed = v.safeParse(LinkSchema, read(storage, linkKey(room)));
  return parsed.success ? parsed.output : { epoch: 0, eventSeq: -1, snapshotSeq: -1 };
}

export function saveLink(room: string, link: Link, storage = defaultStorage()): void {
  write(storage, linkKey(room), link);
}

/** 解散や GM の交代の後に、保存した状態を消す。 */
function clearGm(room: string, storage = defaultStorage()): void {
  remove(storage, keyOf(room));
}

/** この部屋の GM としての保存（状態と epoch）を消す。解散や GM の交代の後に使う。 */
export function forgetGm(room: string, storage = defaultStorage()): void {
  clearGm(room, storage);
  remove(storage, linkKey(room));
}
