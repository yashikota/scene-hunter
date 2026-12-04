import * as v from "valibot";
import { defineHandler } from "void";
import { bearer, errorResponse, roomDeps } from "../../../../src/server/deps";
import { switchHostRole } from "../../../../src/server/services/rooms";
import { HOST_ROLES } from "../../../../src/shared/cert";

export const POST = defineHandler.withValidator({
  body: v.object({ name: v.string(), pubkey: v.string(), role: v.picklist(HOST_ROLES) }),
})(async (c, { body }) => {
  try {
    return await switchHostRole(await roomDeps(c), bearer(c), c.req.param("code") ?? "", body);
  } catch (e) {
    return errorResponse(c, e);
  }
});
