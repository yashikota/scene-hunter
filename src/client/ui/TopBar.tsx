import type { ReactNode } from "react";
import { m } from "../paraglide/messages";

/** 画面の上端：左に画面の名前（「ROUND 2 / 3」など。無ければアプリのロゴ）、右に部屋の番号や印。間に残り時間も置ける。 */
export function TopBar({
  left,
  center,
  right,
}: {
  left?: ReactNode;
  center?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <header className="sh-topbar">
      {left === undefined ? (
        <span className="sh-topbar-brand">
          <img src="/camera.webp" alt="" width={22} height={22} />
          <span className="sh-brand">{m.app_name()}</span>
        </span>
      ) : (
        <span>{left}</span>
      )}
      {center}
      {right}
    </header>
  );
}
