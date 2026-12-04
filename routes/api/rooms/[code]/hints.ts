import * as v from "valibot";
import { defineHandler } from "void";
import { ai } from "void/ai";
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
import { parseJson } from "../../../../src/shared/guards";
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
    const qwen = ai.provider("qwen", {
      apiKeyEnv: "QWEN_API_KEY",
      apiKeyHeader: "Authorization",
      apiKeyPrefix: "Bearer ",
    });
    return await generateHints(
      {
        ai,
        qwen: async (b) => {
          const res = await qwen.fetch("/chat/completions", { body: b });
          if (!res.ok) throw new Error(`qwen api ${res.status}`);
          return parseJson(await res.text());
        },
      },
      image,
      locales,
    );
  } catch (e) {
    if (e instanceof HintGenerationError) return c.json({ error: "hint_generation_failed" }, 502);
    return errorResponse(c, e);
  }
});
