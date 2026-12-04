import { describe, expect, it } from "vite-plus/test";
import { errorResponse, tooMany } from "../../src/server/deps";
import { PayloadTooLargeError, RateLimitedError } from "../../src/server/services/hintInput";
import { AuthError, NotFoundError } from "../../src/server/services/rooms";
import { statusAndBody, withContext } from "./support/cloud";

const respond = (e: unknown) => withContext((c) => errorResponse(c, e)).then(statusAndBody);

describe("errorResponse", () => {
  it("例外の種類を状態コードに直す", async () => {
    expect(await respond(new RangeError("x"))).toMatchObject({ status: 400 });
    expect(await respond(new AuthError("x"))).toMatchObject({ status: 401 });
    expect(await respond(new NotFoundError("x"))).toMatchObject({ status: 404 });
    expect(await respond(new PayloadTooLargeError("x"))).toEqual({
      body: { error: "payload_too_large" },
      status: 413,
    });
    expect(await respond(new RateLimitedError("x"))).toEqual({
      body: { error: "rate_limited" },
      status: 429,
    });
    expect(await withContext(tooMany).then(statusAndBody)).toMatchObject({ status: 429 });
  });

  it("想定外の例外はそのまま投げる", async () => {
    await expect(respond(new Error("boom"))).rejects.toThrow("boom");
  });
});
