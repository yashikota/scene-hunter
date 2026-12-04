import { describe, expect, it } from "vite-plus/test";
import { createRoomStore, randomRoomCode, type RoomRecord } from "../../src/server/roomStore";
import type { JsonKv } from "../../src/server/storage";
import { memoryKv } from "./support/kv";

const rec = (o: Partial<RoomRecord> = {}): RoomRecord => ({
  code: "012345",
  relayUid: "r1",
  moqToken: "tok",
  locale: "ja",
  rounds: 3,
  limitSec: 60,
  createdAt: 1,
  gmPid: "gm1",
  gmSince: 1,
  ...o,
});

function fakeKv(overwriteOnPut?: (v: string) => string) {
  const mem = memoryKv();
  const puts: { key: string; opts: unknown }[] = [];
  const gets: { key: string; opts: unknown }[] = [];
  const kv: JsonKv = {
    async get(key, opts) {
      gets.push({ key, opts });
      return mem.get(key, opts);
    },
    async put(key, value, opts) {
      puts.push({ key, opts });
      await mem.put(key, overwriteOnPut ? overwriteOnPut(value) : value);
    },
    delete: mem.delete,
  };
  return { kv, m: mem.map, puts, gets };
}

describe("roomStore", () => {
  it("round-trips with ttl 43200", async () => {
    const { kv, puts, gets } = fakeKv();
    const s = createRoomStore(kv);
    expect(await s.put(rec())).toBe(true);
    expect(await s.get("012345")).toEqual(rec());
    expect(puts[0]).toEqual({ key: "room:012345", opts: { expirationTtl: 43200 } });
    // 読み取り（無かった結果も）を拠点で覚える時間は最短の 30 秒
    expect(gets.at(-1)).toEqual({ key: "room:012345", opts: { type: "json", cacheTtl: 30 } });
  });

  it("returns false when another relayUid is read back", async () => {
    const { kv } = fakeKv((v) => v.replace(/"relayUid":"[^"]*"/, '"relayUid":"other"'));
    expect(await createRoomStore(kv).put(rec())).toBe(false);
  });

  it("get of missing is null; delete removes", async () => {
    const { kv } = fakeKv();
    const s = createRoomStore(kv);
    expect(await s.get("999999")).toBeNull();
    await s.put(rec());
    await s.delete("012345");
    expect(await s.get("012345")).toBeNull();
  });
});

describe("randomRoomCode", () => {
  it("keeps leading zeros and range", () => {
    expect(randomRoomCode(() => 0)).toBe("000000");
    expect(randomRoomCode(() => 0.9999999)).toBe("999999");
  });

  it("default CSPRNG path yields 6 digits", () => {
    for (let i = 0; i < 200; i++) expect(randomRoomCode()).toMatch(/^\d{6}$/);
  });

  it("store methods work when destructured", async () => {
    const { kv } = fakeKv();
    const { put, get } = createRoomStore(kv);
    expect(await put(rec())).toBe(true);
    expect(await get("012345")).toEqual(rec());
  });
});
