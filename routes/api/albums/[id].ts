import { defineHandler } from "void";
import { photoDeps } from "../../../src/server/deps";
import { readAlbum } from "../../../src/server/services/albums";

/**
 * 公開した写真のページの中身。リンク（推測できない番号）を知っていれば誰でも読める。
 * 無いときも 404 にしない（本番は GET の 404 を SPA の index.html に差し替えるため）。
 */
export const GET = defineHandler(async (c) => {
  c.header("Cache-Control", "no-store");
  return {
    album: await readAlbum({ ...photoDeps(c), storage: c.env.STORAGE }, c.req.param("id") ?? ""),
  };
});
