import * as v from "valibot";
import { HOST_ROLES } from "../shared/cert";
import { LOCALES } from "../shared/locales";
import type { JsonKv } from "./storage";

const RoomRecordSchema = v.object({
  code: v.string(),
  relayUid: v.string(),
  moqToken: v.string(),
  locale: v.picklist(LOCALES),
  rounds: v.number(),
  limitSec: v.number(),
  createdAt: v.number(),
  /** 現在の GM のプレイヤー ID。交代で書き換わる。 */
  gmPid: v.string(),
  adminPid: v.optional(v.string()),
  /** GM 未指定の管理者がロビーを配信するときは admin。 */
  hostRole: v.optional(v.picklist(HOST_ROLES)),
  /** 現在の GM になった時刻（UNIX 秒）。これより前に発行された交代証は使えない。 */
  gmSince: v.number(),
});
export type RoomRecord = v.InferOutput<typeof RoomRecordSchema>;

const ROOM_TTL_SEC = 43200;
/** KV の読み取りを各拠点で覚える時間の下限（秒）。 */
const KV_CACHE_TTL_SEC = 30;

const key = (code: string) => `room:${code}`;

export function createRoomStore(kv: JsonKv) {
  async function get(code: string): Promise<RoomRecord | null> {
    // KV は無かったという結果も各拠点で覚える（既定 60 秒）。できた直後の部屋や GM の交代が見えるのを早めるため、
    // 覚える時間を最短の 30 秒にする。
    // 形の違う記録（古い版が書いたもの、壊れたもの）は、無い部屋として扱う。
    const raw = await kv.get(key(code), { type: "json", cacheTtl: KV_CACHE_TTL_SEC });
    const parsed = v.safeParse(RoomRecordSchema, raw);
    return parsed.success ? parsed.output : null;
  }

  async function put(rec: RoomRecord): Promise<boolean> {
    await kv.put(key(rec.code), JSON.stringify(rec), { expirationTtl: ROOM_TTL_SEC });
    const back = await get(rec.code);
    return (
      back?.relayUid === rec.relayUid &&
      back.gmPid === rec.gmPid &&
      back.gmSince === rec.gmSince &&
      back.adminPid === rec.adminPid &&
      back.hostRole === rec.hostRole
    );
  }

  async function del(code: string): Promise<void> {
    await kv.delete(key(code));
  }

  return { put, get, delete: del };
}

// 2^32 を 1,000,000 で割り切れる最大の倍数。これ以上の値は棄却して剰余の偏りを避ける。
const UNBIASED_LIMIT = Math.floor(2 ** 32 / 1_000_000) * 1_000_000;

function secureRoomNumber(): number {
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    const n = buf[0] ?? UNBIASED_LIMIT;
    if (n < UNBIASED_LIMIT) return n % 1_000_000;
  }
}

/** `rand` はテスト用の差し替え。省略時は CSPRNG と棄却サンプリングを使う。 */
export function randomRoomCode(rand?: () => number): string {
  const n = rand ? Math.floor(rand() * 1_000_000) : secureRoomNumber();
  return String(n).padStart(6, "0");
}
