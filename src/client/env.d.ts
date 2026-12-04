// Vite が import.meta.env に入れる、この画面で使う環境変数の型。
interface ImportMetaEnv {
  /** サーバーの公開鍵（参加証の署名の確かめに使う）。 */
  readonly VITE_SERVER_PUBLIC_KEY?: string;
}
