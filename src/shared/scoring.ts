export const BASE_POINTS = [1000, 700, 400] as const;
/** BASE_POINTS と同じ並びの順位。 */
const PODIUM_RANKS = [1, 2, 3] as const;

/** プレイヤーのターンの制限時間（秒）。毎回 3 分で固定し、得点の速さの倍率もこの 3 分を基準に計算する。 */
export const TURN_LIMIT_SEC = 180;
/** 提出した後に撮り直して出し直せる回数。 */
export const MAX_RESUBMITS = 2;
/** 出し直し 1 回あたりの減点（そのラウンドの得点から引く。0 点より下にはしない）。 */
export const RESUBMIT_PENALTY = 100;

/** 全員が提出してからターンを終えるまでの待ち時間。最後に提出した人も、この間に撮り直しを始められる。 */
export const CLOSING_GRACE_MS = 15_000;

/** 出し直しの回数に応じた減点。 */
export function resubmitPenalty(resubmits: number): number {
  return Math.max(0, Math.min(resubmits, MAX_RESUBMITS)) * RESUBMIT_PENALTY;
}

export function speedMultiplier(tMs: number, limitMs: number): number {
  const t = Math.min(Math.max(tMs, 0), limitMs);
  return 1 - (0.5 * t) / limitMs;
}

export function streakBonus(streak: number): number {
  return Math.max(0, Math.min(streak - 1, 5)) * 100;
}

export interface RoundScore {
  pid: string;
  rank: 1 | 2 | 3 | null;
  tMs: number | null;
  multiplier: number | null;
  points: number;
  bonus: number;
  streak: number;
  /** 出し直しによる減点（points から引いた後の値が points）。出し直していなければ 0。 */
  penalty?: number | undefined;
}

export function scoreRound(input: {
  picks: string[];
  tMs: Record<string, number>;
  limitMs: number;
  prevStreak: Record<string, number>;
  participants: string[];
  /** 出し直しの回数（無ければ 0）。 */
  resubmits?: Record<string, number>;
}): RoundScore[] {
  const { picks, tMs, limitMs, prevStreak, participants } = input;
  const resubmits = input.resubmits ?? {};

  if (picks.length > BASE_POINTS.length) {
    throw new RangeError(
      `scoreRound: picks has ${picks.length} entries, max is ${BASE_POINTS.length}`,
    );
  }
  if (new Set(picks).size !== picks.length) {
    throw new RangeError("scoreRound: picks contains duplicate pids");
  }

  return participants.map((pid) => {
    const index = picks.indexOf(pid);
    const picked = index !== -1;
    const t = tMs[pid] ?? null;

    if (!picked) {
      return {
        pid,
        rank: null,
        tMs: t,
        multiplier: null,
        points: 0,
        bonus: 0,
        streak: 0,
        penalty: 0,
      };
    }

    if (t === null) {
      throw new Error(`scoreRound: picked participant ${pid} has no tMs`);
    }

    const multiplier = speedMultiplier(t, limitMs);
    const base = BASE_POINTS[index] ?? 0;
    const rank = PODIUM_RANKS[index] ?? null;
    const streak = (prevStreak[pid] ?? 0) + 1;
    const raw = Math.round(base * multiplier);
    const count = Object.hasOwn(resubmits, pid) ? (resubmits[pid] ?? 0) : 0;
    const penalty = Math.min(raw, resubmitPenalty(count));

    return {
      pid,
      rank,
      tMs: t,
      multiplier,
      points: raw - penalty,
      bonus: streakBonus(streak),
      streak,
      penalty,
    };
  });
}
