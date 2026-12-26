// ゲームの流れの検査（モデル検査と PBT）で共有する、不変条件と画面の比べ方。
import { snapshotOf, type GmState, type Phase } from "../../src/client/game/gmMachine";
import { applySnapshot, initialView, type PlayerView } from "../../src/client/game/playerView";
import type { GmEvent } from "../../src/shared/protocol";

/** xs[i]（無ければ投げる）。 */
export function at<T>(xs: readonly T[], i: number): T {
  const x = xs[i];
  if (x === undefined) throw new RangeError(`${i} は範囲の外（長さ ${xs.length}）`);
  return x;
}

export const PHASES: Phase[] = [
  "lobby",
  "gmTurn",
  "hinting",
  "hintError",
  "hintReady",
  "playerTurn",
  "picking",
  "reveal",
  "final",
];
export const EVENT_TYPES: GmEvent["type"][] = [
  "lobby",
  "gm_turn",
  "hinting",
  "hint_ready",
  "hint_error",
  "player_turn",
  "hint",
  "picking",
  "submitted",
  "closing",
  "results",
  "ranking",
  "final",
  "transfer",
  "dissolved",
];

/** イベントで伝える範囲の画面（参加者の一覧はゲーム中はスナップショットで伝えるので、ロビーでだけ比べる）。 */
export function project(v: PlayerView) {
  return {
    phase: v.phase,
    round: v.round,
    gameId: v.phase === "lobby" ? null : v.gameId,
    hints: v.hints,
    submitted: [...v.submitted].toSorted(),
    resubmits: v.resubmits,
    closingLocalAt: v.closingLocalAt,
    redoing: v.redoing,
    results: v.results,
    ranking: v.ranking,
    final: v.final,
    players:
      v.phase === "lobby"
        ? v.players.map((p) => ({ pid: p.pid, label: p.label, away: p.away }))
        : null,
  };
}

export const snapView = (s: GmState, now: number, lastEventSeq: number): PlayerView =>
  applySnapshot(
    initialView(),
    { ...snapshotOf(s, now), pid: "gm", seq: 0, epoch: 1, lastEventSeq },
    now,
  );

/** 不変条件。破れていればその説明を返す。 */
export function violation(s: GmState): string | null {
  const left = s.left ?? [];
  if (!PHASES.includes(s.phase)) return `知らないフェーズ ${s.phase}`;
  if (s.phase === "lobby" ? s.round !== 0 : s.round < 1 || s.round > s.rounds)
    return `ラウンド ${s.round}`;
  if (new Set(s.picks).size !== s.picks.length) return "選択が重複";
  if (s.picks.length > 3) return "選択が 3 つより多い";
  const ties = s.ties ?? [];
  if (new Set(ties).size !== ties.length) return "同点が重複";
  for (const pid of ties) if (s.picks.indexOf(pid) < 1) return `1 つ前の無い ${pid} が同点`;
  for (const pid of s.picks) {
    if (!s.submissions[pid]) return `提出の無い ${pid} を選んでいる`;
    if (s.photoValid[pid] === false) return `無効な ${pid} を選んでいる`;
  }
  for (const pid of Object.keys(s.submissions)) {
    if (!s.players[pid]) return `知らない ${pid} の提出`;
    if (!s.shutters[pid]) return `shutter の無い ${pid} の提出`;
    // 結果の画面（reveal / final）では、出た人の写真もそのまま残す（得点になった後なので）
    if ((s.phase === "playerTurn" || s.phase === "picking") && left.includes(pid))
      return `出た ${pid} の提出が残っている`;
  }
  for (const [pid, p] of Object.entries(s.players)) {
    if (!Number.isInteger(p.total) || p.total < 0) return `${pid} の得点 ${p.total}`;
    if (s.phase === "lobby" && left.includes(pid)) return `出た ${pid} がロビーに居る`;
  }
  const redoing = s.redoing ?? [];
  const closing = typeof s.closingAt === "number";
  if (s.phase !== "playerTurn" && (closing || redoing.length > 0))
    return "ターンの外に、締め切りか撮り直し中の人が残っている";
  for (const pid of redoing) if (!s.submissions[pid]) return `提出の無い ${pid} が撮り直し中`;
  if (s.phase === "playerTurn" && s.turnStartedAt === null) return "ターンの開始時刻が無い";
  if ((s.phase === "hintReady" || s.phase === "playerTurn") && s.hints.length !== 5)
    return "ヒントが 5 つでない";
  if (s.hintsSent > s.hints.length) return "出したヒントの数がヒントより多い";
  return null;
}
