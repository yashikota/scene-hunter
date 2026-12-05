import { defineHandler } from "void";
import { allow } from "../../../../src/server/limits";
import { clientIp, limiter, tooMany } from "../../../../src/server/deps";
import { createRoomStore } from "../../../../src/server/roomStore";
import { roomExists } from "../../../../src/server/services/rooms";

/**
 * 部屋があるかだけを返す（{ exists: true } か { exists: false }。どちらも 200）。
 * 404 にしないのは、本番（Void / Cloudflare）が GET の 404 を SPA の index.html（200）に差し替えるため。名前を入れてもらう前に、番号の打ち間違いを知らせるために使う。
 * 入るとき（join）と同じ RL_JOIN で IP ごとに数えるが、入る回数を食わないよう別のキーにする。
 * そのため IP ごとに 1 分あたり join と確かめがそれぞれ RL_JOIN の上限（void.config.ts、200 回）まで通る。
 * 1 つの Wi-Fi（同じ IP）から 100 人が 1 分のうちに入っても 429 にならない。番号は 10^6 通りあり、存在は join でも
 * 分かるので、確かめを分けても総当たりのしやすさはほとんど変わらない。
 */
export const GET = defineHandler(async (c) => {
  if (!(await allow(limiter(c, "RL_JOIN"), `exists:${clientIp(c)}`))) return tooMany(c);
  const store = createRoomStore(c.env.KV);
  return { exists: await roomExists(store, c.req.param("code") ?? "") };
});
