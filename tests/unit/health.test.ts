import { describe, expect, it, vi } from "vite-plus/test";
import { GET } from "../../routes/api/health";
import { invoke } from "./support/cloud";
import { roomRecord } from "./support/fixtures";

// 回数制限の binding を選ぶとき e2e のモードか（SH_E2E）を読む。worker の外なので void/env を差し替える。
vi.mock("void/env", () => ({ env: {} }));

describe("GET /api/health", () => {
  it("ok: true を返す", async () => {
    const res = await invoke(GET, { url: "http://localhost/api/health" });
    expect(res).toEqual({ ok: true });
  });
});

describe("GET /api/rooms/:code", async () => {
  const { GET: GET_EXISTS } = await import("../../routes/api/rooms/[code]/index");
  const exists = (code: string, ok = true) =>
    invoke(GET_EXISTS, {
      route: "/api/rooms/:code",
      url: `http://localhost/api/rooms/${code}`,
      init: { headers: { "cf-connecting-ip": "203.0.113.1" } },
      env: {
        RL_JOIN: { limit: async () => ({ success: ok }) },
        KV: {
          get: async (k: string) => (k === "room:111111" ? roomRecord({ code: "111111" }) : null),
        },
      },
    });

  it("無い部屋も 404 にせず { exists: false } を返す（本番では GET の 404 が SPA の HTML になるため）", async () => {
    expect(await exists("111111")).toEqual({ exists: true });
    expect(await exists("000000")).toEqual({ exists: false });
    expect(await exists("abc")).toEqual({ exists: false });
  });

  it("上限を超えたら 429", async () => {
    expect(await exists("111111", false)).toMatchObject({ status: 429 });
  });
});
