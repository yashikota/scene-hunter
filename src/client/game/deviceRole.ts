import type { HostRole } from "../../shared/cert";
/** UA は初期値にだけ使い、ロビーで本人が切り替えられる。 */
export function defaultHostRole(ua: string = navigator.userAgent): HostRole {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ? "gm" : "admin";
}
