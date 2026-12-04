// 形の分からない値（JSON、例外、外から来たもの）を、型の主張（as）を使わずに確かめるための関数。

/** null でないオブジェクト（配列も含む）。中身のキーは unknown として読める。 */
export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** list のどれかと等しいか。等しければ x をその要素の型として扱える。 */
export function isOneOf<T>(list: readonly T[], x: unknown): x is T {
  return list.some((item) => item === x);
}

/** void の fetch などが投げる Error の HTTP の状態。無ければ undefined。 */
export function httpStatusOf(e: unknown): number | undefined {
  if (!(e instanceof Error) || !("status" in e)) return undefined;
  return typeof e.status === "number" ? e.status : undefined;
}

/** JSON を読む。壊れていれば undefined。値は unknown のまま返す。 */
export function parseJson(text: string): unknown {
  try {
    const v: unknown = JSON.parse(text);
    return v;
  } catch {
    return undefined;
  }
}
