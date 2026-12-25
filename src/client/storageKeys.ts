// この端末に覚えておく値の置き場（localStorage と sessionStorage のキー）。キーはここだけで決める。

/** 画面の言語（localStorage）。 */
export const LOCALE_KEY = "sh:locale";
/** 最後に使った名前（localStorage）。 */
export const NAME_KEY = "sh:name";
/** 部屋の一員としての資格（sessionStorage）。 */
export const meKey = (code: string) => `sh:me:${code}`;
/** 直前のゲームの写真の一覧（sessionStorage）。 */
export const albumKey = (code: string) => `sh:album:${code}`;
/** GM の状態（localStorage）。 */
export const gmStateKey = (room: string) => `sh:gm:${room}`;
/** GM の gm/{epoch} の続き番号（localStorage）。 */
export const gmLinkKey = (room: string) => `sh:gmlink:${room}`;
