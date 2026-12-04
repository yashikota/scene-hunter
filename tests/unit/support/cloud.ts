// route の handler を、本物の Hono の Context（void の CloudContext と同じ形）で呼ぶための道具。
// 偽の Context を手で作らずに済むので、handler が使う c.req や c.json は本番と同じに動く。
import { Hono } from "hono";
import type { CloudContext, CloudEnv } from "void";

export interface Invocation {
  /** Hono のルートの形（例："/api/rooms/:code/hints"）。c.req.param を読む handler に要る。 */
  route?: string;
  url: string;
  init?: RequestInit;
  /** c.env に入る binding。使うものだけを渡す。 */
  env?: object;
}

/** handler を呼び、その返り値（Response か、void が JSON にする前の値）をそのまま返す。 */
export async function invoke(
  handler: (c: CloudContext) => unknown,
  { route = "*", url, init, env = {} }: Invocation,
): Promise<unknown> {
  let out: unknown;
  let error: unknown;
  const app = new Hono<CloudEnv>();
  app.all(route, async (c) => {
    try {
      out = await handler(c);
    } catch (e) {
      error = e;
    }
    return c.body(null, 204);
  });
  await app.request(url, init, env);
  if (error !== undefined) throw error;
  return out;
}

/** handler に Context だけを渡して、Context を使う関数（errorResponse など）を試す。 */
export async function withContext<T>(
  f: (c: CloudContext) => T,
  url = "http://localhost/",
  env: object = {},
): Promise<Awaited<T>> {
  let out: { value: Awaited<T> } | undefined;
  await invoke(
    async (c) => {
      out = { value: await f(c) };
    },
    { url, env },
  );
  if (!out) throw new Error("handler was not called");
  return out.value;
}

/** Response の状態と JSON の本文。 */
export async function statusAndBody(res: unknown): Promise<{ status: number; body: unknown }> {
  if (!(res instanceof Response)) throw new TypeError("expected a Response");
  const body: unknown = await res.json();
  return { status: res.status, body };
}
