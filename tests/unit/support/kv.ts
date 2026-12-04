// テスト用の、メモリに置く KV（src/server/storage.ts の JsonKv）。
import { parseJson } from "../../../src/shared/guards";
import type { JsonKv } from "../../../src/server/storage";

export function memoryKv(map = new Map<string, string>()): JsonKv & { map: Map<string, string> } {
  return {
    map,
    get: async (key) => {
      const v = map.get(key);
      return v === undefined ? null : parseJson(v);
    },
    put: async (key, value) => {
      map.set(key, value);
    },
    delete: async (key) => {
      map.delete(key);
    },
  };
}

/** KV に置かれた JSON を読む（無ければ undefined）。 */
export function readKv(kv: { map: Map<string, string> }, key: string): unknown {
  const v = kv.map.get(key);
  return v === undefined ? undefined : parseJson(v);
}
