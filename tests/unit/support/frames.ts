// テストで、送られたフレーム（封筒の JSON の UTF-8）を読み戻す。
import * as v from "valibot";
import { EnvelopeSchema } from "../../../src/shared/envelope";
import { parseJson } from "../../../src/shared/guards";

export type ReadFrame = v.InferOutput<typeof EnvelopeSchema>;

/** フレームを封筒として読む。形が違えば投げる。 */
export function readFrame(bytes: Uint8Array): ReadFrame {
  return v.parse(EnvelopeSchema, parseJson(new TextDecoder().decode(bytes)));
}

const HeaderSchema = v.looseObject({ type: v.string(), seq: v.number() });

/** フレームの本文の type と seq（ほかの項目もそのまま入る）。 */
export function frameBody(bytes: Uint8Array): v.InferOutput<typeof HeaderSchema> {
  return v.parse(HeaderSchema, readFrame(bytes).body);
}
