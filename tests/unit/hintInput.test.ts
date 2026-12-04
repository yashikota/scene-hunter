import { describe, expect, it } from "vite-plus/test";
import { issueRoomToken } from "../../src/server/hmac";
import { MAX_PHOTO_BYTES, photoKey } from "../../src/server/presign";
import { createRoomStore } from "../../src/server/roomStore";
import {
  hintLocales,
  loadHintInput,
  PayloadTooLargeError,
  RateLimitedError,
} from "../../src/server/services/hintInput";
import type { HintInputDeps } from "../../src/server/services/hintInput";
import { AuthError, NotFoundError } from "../../src/server/services/rooms";

const SECRET = "test-secret";
const NOW_MS = 1_800_000_000_000;
const CODE = "123456";
const GM = "11111111-1111-4111-8111-111111111111";
const PL = "22222222-2222-4222-8222-222222222222";
const keyOf = (pid: string, code = CODE) =>
  photoKey({ code, gameId: "g1", round: 1, pid, rand: "0123456789abcdef" });

async function setup(opts: { size?: number; limited?: string[] } = {}) {
  const kvMap = new Map<string, string>();
  const kv = {
    get: async (k: string) => (kvMap.has(k) ? JSON.parse(kvMap.get(k)!) : null),
    put: async (k: string, v: string) => void kvMap.set(k, v),
    delete: async (k: string) => void kvMap.delete(k),
  } as never;
  const store = createRoomStore(kv);
  await store.put({
    code: CODE,
    relayUid: "u",
    moqToken: "t",
    locale: "en",
    rounds: 3,
    limitSec: 60,
    createdAt: NOW_MS / 1000,
    gmPid: GM,
    gmSince: NOW_MS / 1000,
  });
  const counted: string[] = [];
  const fetched: string[] = [];
  const bytes = new Uint8Array([1, 2, 3]);
  const d: HintInputDeps = {
    store,
    hmacSecret: SECRET,
    now: () => NOW_MS,
    photos: {
      get: async (key: string) => {
        fetched.push(key);
        return key.includes("missing")
          ? null
          : ({ size: opts.size ?? bytes.length, arrayBuffer: async () => bytes.buffer } as never);
      },
    } as never,
    allow: async (key) => {
      counted.push(key);
      return !(opts.limited ?? []).includes(key);
    },
  };
  const tok = (role: "gm" | "player", pid: string) =>
    issueRoomToken(SECRET, { room: CODE, role, pid, exp: NOW_MS / 1000 + 1000 });
  return { d, tok, counted, fetched, bytes };
}

describe("hintLocales", () => {
  it("頼まれた言語を重複なしで、無ければ部屋の言語だけ", () => {
    expect(hintLocales(["ja", "en", "ja"], "ko")).toEqual(["ja", "en"]);
    expect(hintLocales([], "ko")).toEqual(["ko"]);
    expect(hintLocales(undefined, "ko")).toEqual(["ko"]);
  });
});

describe("loadHintInput", () => {
  it("GM 本人の写真なら、写真のバイト列と言語の一覧を返し、部屋と IP の両方で数える", async () => {
    const { d, tok, counted, fetched, bytes } = await setup();
    const r = await loadHintInput(d, await tok("gm", GM), CODE, "1.2.3.4", {
      key: keyOf(GM),
      locales: ["ja", "en"],
    });
    expect([...r.image]).toEqual([...bytes]);
    expect(r.locales).toEqual(["ja", "en"]);
    expect(counted).toEqual([CODE, "ip:1.2.3.4"]);
    expect(fetched).toEqual([keyOf(GM)]);
  });

  it("言語の一覧が無ければ部屋の言語", async () => {
    const { d, tok } = await setup();
    const r = await loadHintInput(d, await tok("gm", GM), CODE, "ip", { key: keyOf(GM) });
    expect(r.locales).toEqual(["en"]);
  });

  it("GM でなければ、回数を数える前に AuthError", async () => {
    const { d, tok, counted } = await setup();
    await expect(
      loadHintInput(d, await tok("player", PL), CODE, "ip", { key: keyOf(PL) }),
    ).rejects.toBeInstanceOf(AuthError);
    expect(counted).toEqual([]);
  });

  it("部屋の回数を超えたら IP は数えず、写真も読まない", async () => {
    const { d, tok, counted, fetched } = await setup({ limited: [CODE] });
    await expect(
      loadHintInput(d, await tok("gm", GM), CODE, "ip", { key: keyOf(GM) }),
    ).rejects.toBeInstanceOf(RateLimitedError);
    expect(counted).toEqual([CODE]);
    expect(fetched).toEqual([]);
  });

  it("IP の回数を超えても RateLimitedError", async () => {
    const { d, tok } = await setup({ limited: ["ip:9.9.9.9"] });
    await expect(
      loadHintInput(d, await tok("gm", GM), CODE, "9.9.9.9", { key: keyOf(GM) }),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });

  it.each([
    ["形がおかしいキー", "rooms/../x.jpg"],
    ["ほかの人の写真", keyOf(PL)],
    ["ほかの部屋の写真", keyOf(GM, "654321")],
  ])("%s は RangeError（写真は読まない）", async (_, key) => {
    const { d, tok, fetched } = await setup();
    await expect(loadHintInput(d, await tok("gm", GM), CODE, "ip", { key })).rejects.toBeInstanceOf(
      RangeError,
    );
    expect(fetched).toEqual([]);
  });

  it("写真が無ければ NotFoundError", async () => {
    const { d, tok } = await setup();
    const key = photoKey({
      code: CODE,
      gameId: "missing",
      round: 1,
      pid: GM,
      rand: "0123456789abcdef",
    });
    await expect(loadHintInput(d, await tok("gm", GM), CODE, "ip", { key })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("写真が上限より大きければ PayloadTooLargeError", async () => {
    const { d, tok } = await setup({ size: MAX_PHOTO_BYTES + 1 });
    await expect(
      loadHintInput(d, await tok("gm", GM), CODE, "ip", { key: keyOf(GM) }),
    ).rejects.toBeInstanceOf(PayloadTooLargeError);
  });
});
