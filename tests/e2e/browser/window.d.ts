// e2e テストがページの window に入れるもの。page.evaluate の中から型を付けて使う。
import type * as Axe from "axe-core";
import type { ForgeTools } from "./forgeTools";

declare global {
  interface Window {
    /** a11y.spec.ts が addScriptTag で入れる axe-core。 */
    axe?: typeof Axe;
    /** roles.spec.ts が exposeFunction で入れる、接続が切れた表示を記録する関数。 */
    recordDisconnect?: () => Promise<void>;
    /** anticheat.spec.ts の第三者の道具（forgeTools.ts を import すると入る）。 */
    __shForge?: ForgeTools;
  }
}
