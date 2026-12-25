// GM の状態機械（本物の gmReduce）の総当たりのモデル検査。
//
// 小さな部屋（GM と 2 人、途中から 1 人、2 ラウンド）で、GM が受け取りうるアクションをすべての状態で
// すべて試し、たどり着ける状態を幅優先で全部たどる。時刻は 30 秒刻みの「待つ」でだけ進め、状態の同一視では
// 時刻を「いま」からの差に直す（gmReduce は時刻の差にしか依らないので、これで状態の数が有限になる）。
//
// 確かめること：
// - 安全性：どの状態でも不変条件（ラウンドの範囲、選択は有効な提出の中から 3 つまで、得点は 0 以上の整数 …）が成り立つ
// - 表示の一致：どの遷移でも、遷移前のスナップショットから作った画面に、遷移で流したイベントを当てた結果が、
//   遷移後のスナップショットから作った画面と（イベントで伝える範囲で）一致する
// - 行き止まりが無い：解散していないどの状態からも、最終結果（final）にたどり着ける
// - 網羅：全フェーズ、全イベントの種類、各フェーズで効くはずのアクションをすべて踏んだ
import { describe, expect, it } from "vite-plus/test";
import { PHASES, EVENT_TYPES, at } from "./gameModel";
import {
  fingerprint,
  initialNode,
  keyOfNode,
  MUST,
  successors,
  type Config as BaseConfig,
  type Node,
} from "../model/graph";
import { exploreAll, layerOf } from "../model/layers";

interface Config extends BaseConfig {
  /** 状態数の上限（超えたら抽象化を見直す）。 */
  maxStates: number;
}

interface Graph {
  nodes: Node[];
  /** たどった状態の鍵（keys[i] が nodes[i] の鍵）。 */
  keys: string[];
  transitions: number;
  phases: Set<string>;
  events: Set<string>;
  effective: Map<string, Set<string>>;
}

/** 幅優先でたどり着ける状態を全部たどり、各状態と各遷移で検査する。破れていたら例外を投げる。 */
function explore(cfg: Config, exact = false): Graph {
  const index = new Map<string, number>();
  const nodes: Node[] = [];
  const succ: number[][] = [];
  const phases = new Set<string>();
  const events = new Set<string>();
  /** フェーズごとに、状態を変えたかイベントを流したアクション。 */
  const effective = new Map<string, Set<string>>();
  let transitions = 0;
  const visit = (n: Node): number => {
    const k = keyOfNode(n, exact);
    let i = index.get(k);
    if (i === undefined) {
      i = nodes.length;
      index.set(k, i);
      nodes.push(n);
      succ.push([]);
    }
    return i;
  };
  const fail = (msg: string, path: number): never => {
    throw new Error(`[${cfg.name}] ${msg}\n状態：${JSON.stringify(at(nodes, path).state)}`);
  };
  visit(initialNode(cfg));
  for (let i = 0; i < nodes.length; i++) {
    const n = at(nodes, i);
    const s = n.state;
    phases.add(s.phase);
    if (nodes.length > cfg.maxStates) {
      const hist = new Map<string, number>();
      for (const m of nodes) {
        const k = `${m.state.phase} r${m.state.round}`;
        hist.set(k, (hist.get(k) ?? 0) + 1);
      }
      throw new Error(
        `[${cfg.name}] 状態が ${cfg.maxStates} を超えた：${JSON.stringify([...hist])}`,
      );
    }
    try {
      for (const { label, kind, next, emit } of successors(n, cfg)) {
        transitions++;
        if (label !== "wait") {
          if (!effective.has(s.phase)) effective.set(s.phase, new Set());
          effective.get(s.phase)!.add(kind);
        }
        for (const e of emit) events.add(e.type);
        at(succ, i).push(visit(next));
      }
    } catch (e) {
      fail(
        `状態 #${i}（${s.phase} r${s.round}）：${e instanceof Error ? e.message : String(e)}`,
        i,
      );
    }
  }

  // 行き止まりが無い：final から逆にたどって、解散していない全状態に届く
  const pred: number[][] = nodes.map(() => []);
  succ.forEach((ts, i) => ts.forEach((t) => at(pred, t).push(i)));
  const canFinish = new Uint8Array(nodes.length);
  const queue = nodes.flatMap((n, i) => (n.state.phase === "final" ? [i] : []));
  for (const i of queue) canFinish[i] = 1;
  while (queue.length) {
    for (const p of at(pred, queue.pop()!)) {
      if (canFinish[p]) continue;
      canFinish[p] = 1;
      queue.push(p);
    }
  }
  const stuck = nodes.findIndex((n, i) => !n.state.dissolved && !canFinish[i]);
  if (stuck >= 0) fail(`状態 #${stuck} から最終結果に行けない`, stuck);
  return { nodes, keys: [...index.keys()], transitions, phases, events, effective };
}

// 1 つの部屋に全部の操作を許すと状態が数百万になるので、確かめたい組み合わせごとに部屋を分ける。
// GM の操作（開始・ヒント・選択・次へ・ロビーへ・解散・交代）はどの部屋でも全部試す。
const CONFIGS: Config[] = [
  {
    // ラウンドの切り替え（nextRound で次の gm_turn）と、ラウンドをまたぐ得点・連続ボーナス・最終結果
    name: "2 ラウンドの流れ",
    players: {
      a: ["shutter", "submit", "valid", "invalid", "pick"],
      b: ["shutter", "submit", "pick"],
    },
    late: {},
    rounds: 2,
    clock: "jump",
    maxStates: 300_000,
  },
  {
    // 撮り直しと出し直し（回数の上限、30 秒の提出待ち、前と同じ写真の出し直し）
    name: "出し直し",
    players: {
      a: ["shutter", "submit", "resubmit", "submitLate", "redo", "undo", "pick"],
      b: ["shutter", "submit"],
    },
    late: {},
    rounds: 1,
    clock: "steps",
    maxStates: 300_000,
  },
  {
    // 全員が提出した後の締め切り（撮り直し中の人を待つ、待っている間に抜ける・離席する・戻る）
    name: "締め切り",
    players: {
      a: ["shutter", "submit", "resubmit", "redo", "undo", "leave", "away", "back"],
      b: ["shutter", "submit", "resubmit", "redo", "away", "back"],
    },
    late: {},
    rounds: 1,
    clock: "jump",
    maxStates: 300_000,
  },
  {
    // ゲームの途中で抜ける・離席する・戻る（全員提出の判定、選択や結果の取り下げ）
    name: "抜ける・離席",
    players: {
      a: ["leave", "away", "back", "shutter", "submit", "valid", "invalid", "pick"],
      b: ["shutter", "submit", "pick", "leave"],
    },
    late: {},
    rounds: 1,
    clock: "jump",
    maxStates: 300_000,
  },
  {
    // ゲームの途中から入った人（そのラウンドには出せない）と、3 人での全員提出
    name: "途中参加",
    players: { a: ["shutter", "submit", "pick"], b: ["away", "back", "shutter", "submit"] },
    late: { c: ["join", "shutter", "submit", "pick", "leave"] },
    rounds: 1,
    clock: "jump",
    maxStates: 300_000,
  },
  {
    // ロビーでの参加・改名・退出・離席（同じ名前の表示名の付け直し、ロビーへ戻ったときの持ち越し）
    name: "ロビー",
    players: { a: ["rename", "leave", "away", "back"], b: ["rename", "leave"] },
    late: { c: ["join", "rename"] },
    rounds: 1,
    clock: "jump",
    maxStates: 300_000,
  },
];

describe("gmReduce の総当たり（モデル検査）", () => {
  const graphs = new Map<string, Graph>();

  it.each(CONFIGS)(
    "$name：全状態で不変条件・表示の一致・行き止まりの無さが成り立つ",
    (cfg) => {
      const g = explore(cfg);
      graphs.set(cfg.name, g);
      console.info(`[${cfg.name}] ${g.nodes.length} 状態、${g.transitions} 遷移`);
    },
    600_000,
  );

  it("どの部屋かで、全フェーズ・全イベントを踏み、各フェーズで効くはずの操作が全部効いた", () => {
    expect(graphs.size, "先の検査が全部通っていること").toBe(CONFIGS.length);
    const phases = new Set<string>();
    const events = new Set<string>();
    const effective = new Map<string, Set<string>>();
    for (const g of graphs.values()) {
      for (const p of g.phases) phases.add(p);
      for (const e of g.events) events.add(e);
      for (const [p, xs] of g.effective)
        for (const x of xs) (effective.get(p) ?? effective.set(p, new Set()).get(p)!).add(x);
    }
    expect([...phases].toSorted()).toEqual([...PHASES].toSorted());
    expect([...events].toSorted()).toEqual([...EVENT_TYPES].toSorted());
    for (const phase of PHASES) {
      const got = effective.get(phase) ?? new Set();
      expect(
        MUST[phase].filter((a) => !got.has(a)),
        `${phase} で一度も効かなかった操作`,
      ).toEqual([]);
    }
  });

  // 全部入りの部屋（tests/model）で使う 2 つの仕組みを、小さな部屋で、分けずに鍵をそのまま使った総当たりと比べる。
  // 途中参加は同一視なしだと 37 万状態（1 分ほど）になるので、普段は外す（全部入りの検査のワークフローで SH_MODEL_EXACT=1 で回す）
  const sample = CONFIGS.filter((c) => process.env.SH_MODEL_EXACT || c.name !== "途中参加");

  it.each(sample)(
    "$name：振る舞いの変わらない違いを同一視しても、たどり着く状態は（同一視して見て）変わらない",
    (cfg) => {
      const exact = explore({ ...cfg, maxStates: 5_000_000 }, true);
      console.info(
        `[${cfg.name}] 同一視なし ${exact.nodes.length} 状態、同一視あり ${(graphs.get(cfg.name) ?? explore(cfg)).keys.length} 状態`,
      );
      const reduced = graphs.get(cfg.name) ?? explore(cfg);
      const fromExact = new Set(exact.nodes.map((n) => keyOfNode(n)));
      expect(fromExact.size).toBe(reduced.keys.length);
      expect(reduced.keys.filter((k) => !fromExact.has(k))).toEqual([]);
      expect(exact.nodes.length, "同一視で状態が減っている").toBeGreaterThan(reduced.keys.length);
    },
    600_000,
  );

  it.each(CONFIGS)(
    "$name：層と分け前に分けてたどっても、分けずにたどった状態とちょうど同じになる",
    (cfg) => {
      const whole = graphs.get(cfg.name) ?? explore(cfg);
      const results = exploreAll(cfg, 3);
      const union = new Set(results.flatMap((r) => r.visited));
      const want = new Set(whole.keys.map(fingerprint));
      expect(union.size).toBe(want.size);
      expect([...want].filter((fp) => !union.has(fp))).toEqual([]);
      // 各層の種は分け前どうしで重ならない
      for (let layer = 1; layer < cfg.rounds * 3; layer++) {
        const seeds = results.filter((r) => r.layer === layer).flatMap((r) => r.seeds);
        expect(new Set(seeds).size, `層 ${layer} の種の重なり`).toBe(seeds.length);
      }
      // ロビーへ戻った先は、どれも層 0 でたどった状態
      const layer0 = new Set(results.filter((r) => r.layer === 0).flatMap((r) => r.visited));
      const back = results.flatMap((r) => [...r.back]);
      expect(back.filter((fp) => !layer0.has(fp))).toEqual([]);
      // 層は、ロビーの状態と 1 ラウンド目のヒントまでが 0、あとはラウンドとフェーズで上がっていく
      expect(
        whole.nodes.filter((n) => n.state.phase === "lobby").every((n) => layerOf(n.state) === 0),
      ).toBe(true);
    },
    600_000,
  );
});
