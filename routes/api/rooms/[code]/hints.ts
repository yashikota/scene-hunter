import * as v from "valibot";
import { defineHandler } from "void";
import { ai } from "void/ai";
import { env } from "void/env";
import { allow } from "../../../../src/server/limits";
import {
  bearer,
  clientIp,
  e2eMode,
  errorResponse,
  limiter,
  roomDeps,
} from "../../../../src/server/deps";
import { e2eHints } from "../../../../src/server/e2e";
import { generateHints, HintGenerationError } from "../../../../src/server/hints";
import { createQwen } from "../../../../src/server/qwen";
import { LOCALES } from "../../../../src/shared/locales";
import { loadHintInput } from "../../../../src/server/services/hintInput";

export const POST = defineHandler.withValidator({
  body: v.object({
    key: v.string(),
    /** ヒントを作る言語の一覧（先頭がもとの言語）。無ければ部屋の言語だけ。古い GM は送らない。 */
    locales: v.optional(v.pipe(v.array(v.picklist(LOCALES)), v.maxLength(LOCALES.length))),
  }),
})(async (c, { body }) => {
  const code = c.req.param("code") ?? "";
  try {
    const d = await roomDeps(c);
    const rl = limiter(c, "RL_HINTS");
    const { image, locales } = await loadHintInput(
      {
        ...d,
        photos: c.env.STORAGE,
        allow: (key) => allow(rl, key),
      },
      bearer(c),
      code,
      clientIp(c),
      body,
    );
    // e2e テストでは AI を呼ばない（写真の確かめまでは本番と同じ道を通す）。
    if (e2eMode(c)) return e2eHints(locales);
    return await generateHints(
      { ai, qwen: createQwen({ apiKey: env.QWEN_API_KEY, baseUrl: env.QWEN_BASE_URL }) },
      image,
      locales,
    );
  } catch (e) {
    if (e instanceof HintGenerationError) return c.json({ error: "hint_generation_failed" }, 502);
    return errorResponse(c, e);
  }
});
