// テストで、送られたフレーム（封筒の JSON の UTF-8）を読み戻す。
import * as v from "valibot";
import { EnvelopeSchema } from "../../../src/shared/envelope";
import { parseJson } from "../../../src/shared/guards";

export type ReadFrame = v.InferOutput<typeof EnvelopeSchema>;

/** フレームを封筒として読む。形が違えば投げる。 */
export function readFrame(bytes: Uint8Array): ReadFrame {
  return v.parse(EnvelopeSchema, parseJson(new TextDecoder().decode(bytes)));
}
