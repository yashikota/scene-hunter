import type { Profile } from "./room";

// DST で回す組み合わせ。それぞれをたくさんのシードで回す。

const base: Omit<Profile, "name"> = { players: 3, rounds: 1, games: 1, faults: {}, maxFaults: 0 };

export const PROFILES: Profile[] = [
  { ...base, name: "平穏（3 人、1 ラウンド）" },
  { ...base, name: "3 ラウンド", rounds: 3 },
  { ...base, name: "2 ゲーム続けて遊ぶ", rounds: 2, games: 2 },
  { ...base, name: "8 人", players: 8, rounds: 2 },
  { ...base, name: "2 人（最少）", players: 2, rounds: 2 },
  { ...base, name: "時間内に出さない人がいる", rounds: 2, skipSubmit: 0.4 },
  { ...base, name: "出し直し", rounds: 2, resubmit: 0.6 },
  { ...base, name: "ヒントの生成が失敗してやり直す", rounds: 2, hintFail: 0.5 },
  { ...base, name: "不正な写真", rounds: 2, invalidPhoto: 0.4 },
  { ...base, name: "同じ名前の人たち", players: 4, sameNames: true, faults: { rename: 0.01, lateJoin: 0.002 }, maxFaults: 6 },
  { ...base, name: "最後に解散", rounds: 2, dissolveAtEnd: true },
  { ...base, name: "回線が切れる", rounds: 2, faults: { sever: 0.003 }, maxFaults: 6 },
  { ...base, name: "ネットワークの分断", rounds: 2, faults: { partition: 0.002 }, maxFaults: 4 },
  { ...base, name: "プレイヤーの再読み込み", rounds: 2, faults: { playerReload: 0.003 }, maxFaults: 6 },
  { ...base, name: "途中で出る人、途中から入る人", players: 4, rounds: 3, faults: { playerLeave: 0.001, lateJoin: 0.002 }, maxFaults: 5 },
  { ...base, name: "away と復帰", rounds: 2, faults: { away: 0.004 }, maxFaults: 8 },
  { ...base, name: "ロビーで改名と言語の変更", games: 2, faults: { rename: 0.01, relocale: 0.01 }, maxFaults: 10 },
  { ...base, name: "GM の再読み込み", rounds: 3, faults: { gmReload: 0.002 }, maxFaults: 3 },
  { ...base, name: "ロビーで GM を渡す", games: 2, faults: { transfer: 0.01 }, maxFaults: 2 },
  {
    ...base,
    name: "全部入り（混沌）",
    players: 4,
    rounds: 3,
    games: 2,
    skipSubmit: 0.1,
    resubmit: 0.2,
    hintFail: 0.2,
    invalidPhoto: 0.1,
    faults: {
      sever: 0.002,
      partition: 0.001,
      playerReload: 0.002,
      playerLeave: 0.0005,
      lateJoin: 0.001,
      away: 0.002,
      rename: 0.005,
      relocale: 0.005,
      gmReload: 0.0005,
      transfer: 0.002,
    },
    maxFaults: 15,
  },
];
