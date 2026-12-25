// サーバーが Cloudflare の KV と R2 に頼むことだけを書いた型。本番では c.env の binding をそのまま渡し、
// テストでは同じ形の小さな偽物を渡す（binding の型は大きく、偽物を丸ごと作れないため）。

/** 部屋の記録の置き場（KV）。値は JSON の文字列で置き、読むときは JSON として受け取る。 */
export interface JsonKv {
  get(key: string, options: { type: "json"; cacheTtl?: number }): Promise<unknown>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

/** R2 の 1 つのオブジェクトのうち、読むところ。 */
interface StoredObject {
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** R2 の一覧の 1 ページ。 */
export type ObjectPage =
  | { objects: { key: string }[]; truncated: false }
  | { objects: { key: string }[]; truncated: true; cursor: string };

export interface PhotoReader {
  get(key: string): Promise<StoredObject | null>;
}

export interface PhotoLister {
  list(options: { prefix: string; cursor?: string }): Promise<ObjectPage>;
}

/** 置いた時刻の分かる一覧（期限の過ぎたものを探すのに使う）。 */
export interface DatedLister {
  list(options: {
    prefix: string;
    cursor?: string;
  }): Promise<
    | { objects: { key: string; uploaded: Date }[]; truncated: false }
    | { objects: { key: string; uploaded: Date }[]; truncated: true; cursor: string }
  >;
}

interface ObjectWriter {
  put(
    key: string,
    value: ArrayBuffer | string,
    options: { httpMetadata: { contentType: string } },
  ): Promise<unknown>;
}

/** 写真のページ（albums/ 以下）を作り、読み、消すのに要るもの。 */
export type AlbumStorage = PhotoReader & PhotoLister & PhotoRemover & ObjectWriter;

export interface PhotoRemover {
  delete(keys: string[]): Promise<void>;
}
