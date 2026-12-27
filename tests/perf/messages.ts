import type { MessagePort } from "node:worker_threads";
import type { PlayerView } from "../../src/client/game/playerView";
import type { PlayerEventBody } from "../../src/client/game/playerEngine";
import type { Cert } from "../../src/shared/cert";

// 負荷テストのスレッドどうしでやり取りするメッセージ。

export interface Identity {
  pid: string;
  kp: CryptoKeyPair;
  cert: Cert;
}

/** スレッドを始めるときに 1 度だけ送る。 */
export type WorkerInit =
  | { role: "relay"; ports: MessagePort[] }
  | { role: "players"; relay: MessagePort; ids: Identity[]; gmPid: string; serverPub: string };

/** 端末から Relay へ：port を回線の片側にして、新しい接続を受けてもらう。label はバイト数の集計に使う。 */
export interface OpenRequest {
  label: string;
  port: MessagePort;
}

/** 画面が揃ったかを確かめるのに要る分だけの、プレイヤーの画面。 */
export interface ViewSummary {
  phase: PlayerView["phase"];
  players: number;
  hints: number;
  submitted: number;
  photos: number;
  final: number;
}

/** Relay との間でやり取りしたバイト数。 */
export interface Traffic {
  /** Relay からこの端末へ。 */
  down: number;
  /** この端末から Relay へ。 */
  up: number;
}

export type ToPlayers =
  | { type: "join" }
  | { type: "send"; bodies: Record<string, PlayerEventBody[]> };
export type ToRelay = { type: "reset" } | { type: "traffic" };
export type FromWorker =
  | { type: "ready" }
  | { type: "reset" }
  | { type: "views"; views: Record<string, ViewSummary> }
  | { type: "traffic"; traffic: Map<string, Traffic> };
