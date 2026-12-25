import * as v from "valibot";
import { defineHandler } from "void";
import { allow } from "../../../../src/server/limits";
import { bearer, errorResponse, limiter, photoDeps, tooMany } from "../../../../src/server/deps";
import { verifyRoomToken } from "../../../../src/server/hmac";
import { publishAlbum, unpublishAlbum } from "../../../../src/server/services/albums";
import { PublishAlbumSchema } from "../../../../src/shared/album";

/** 写真のページを公開する（GM だけ）。 */
export const POST = defineHandler.withValidator({ body: PublishAlbumSchema })(async (
  c,
  { body },
) => {
  try {
    const d = { ...photoDeps(c), storage: c.env.STORAGE };
    const code = c.req.param("code") ?? "";
    // 写真を何十枚も写す重い操作なので、アップロードと同じ上限で、別のキーで数える
    const p = await verifyRoomToken(d.hmacSecret, bearer(c), Math.floor(d.now() / 1000));
    if (p && !(await allow(limiter(c, "RL_UPLOAD"), `album:${code}:${p.pid}`))) return tooMany(c);
    return await publishAlbum(d, bearer(c), code, body);
  } catch (e) {
    return errorResponse(c, e);
  }
});

/** 公開した写真のページを消す（GM だけ）。 */
export const DELETE = defineHandler.withValidator({ body: v.object({ gameId: v.string() }) })(
  async (c, { body }) => {
    try {
      const d = { ...photoDeps(c), storage: c.env.STORAGE };
      await unpublishAlbum(d, bearer(c), c.req.param("code") ?? "", body.gameId);
      return { ok: true };
    } catch (e) {
      return errorResponse(c, e);
    }
  },
);
