// 状態グラフを「層」に分けて、層ごと・分け前（シャード）ごとに別々に総当たりする仕組み（docs/verification.md）。
//
// 層は、ゲームの流れで後戻りしない区切り：
//   層 0                ：ロビーと 1 ラウンド目の GM のターン〜ヒント（lobby, gmTurn, hinting, hintError, hintReady）
//   層 3(r-1)+1         ：r ラウンド目のプレイヤーのターン（playerTurn）
//   層 3(r-1)+2         ：r ラウンド目の選択〜結果（picking, reveal, final）
//   層 3(r-1)（r ≥ 2）  ：r ラウンド目の GM のターン〜ヒント
// どの遷移も、層を上げるか同じ層に留まる。ただ 1 つの例外が「ロビーへ」（backToLobby）で、層 0 に戻る。
//
// 層 L の検査は、手前の層から層 L に入ってきた状態（種）を全部集め、指紋で N 個に分けた 1 つから層 L の中だけをたどる。
// 層を上げる遷移の行き先は次の層の種として書き出し、層 0 へ戻る遷移の行き先は指紋だけ書き出す。
// 全部の層・全部の分け前を回したあと、
//   - 層 0 へ戻る行き先が、どれも層 0 の検査でたどった状態であること
//   - 各層の種が、ちょうど 1 つの分け前で一度ずつたどられたこと
// を確かめれば、最初の状態からたどり着ける状態はすべてどれかの分け前でたどったことになる（任意の経路を層の変わり目で
// 切ると、各区間はその層の種から始まり、その層の中に留まるので）。
import type { GmState, Phase } from "../../src/client/game/gmMachine";
import { fingerprint, initialNode, keyOfNode, successors, type Config, type Node } from "./graph";

const STAGE: Record<Phase, number> = {
  lobby: 0,
  gmTurn: 0,
  hinting: 0,
  hintError: 0,
  hintReady: 0,
  playerTurn: 1,
  picking: 2,
  reveal: 2,
  final: 2,
};

export const layerOf = (s: GmState): number =>
  s.phase === "lobby" ? 0 : (s.round - 1) * 3 + STAGE[s.phase];

export const layerCount = (cfg: Config): number => cfg.rounds * 3;

/** 指紋で分け前を決める。 */
export const shardOf = (fp: string, shards: number): number =>
  Number.parseInt(fp.slice(0, 8), 16) % shards;

/** 伸びる Int32Array（何千万の遷移を数値の配列で持つとメモリが足りないので）。 */
class IntList {
  data = new Int32Array(1024);
  length = 0;
  push(x: number): void {
    if (this.length === this.data.length) {
      const next = new Int32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = x;
  }
  get(i: number): number {
    return this.data[i] ?? 0;
  }
}

export interface LayerResult {
  layer: number;
  shard: number;
  shards: number;
  /** この分け前がたどった種（指紋）。 */
  seeds: string[];
  /** たどった状態の指紋（この分け前の中で重複なし）。 */
  visited: string[];
  transitions: number;
  /** 層 0 へ戻る遷移の行き先の指紋。 */
  back: Set<string>;
  /** 層を上げる遷移の行き先の数（層ごと、重複なし）。行き先そのものは onExit で受け取る。 */
  exits: Map<number, number>;
  phases: Set<string>;
  events: Set<string>;
  /** フェーズごとに、状態を変えたかイベントを流したアクション。 */
  effective: Map<string, Set<string>>;
  /** フェーズとラウンドごとの状態の数。 */
  histogram: Map<string, number>;
}

export interface LayerOptions {
  shard: number;
  shards: number;
  /** 層を上げる遷移の行き先（次の層の種）。同じ行き先は一度だけ渡す。 */
  onExit: (layer: number, fp: string, node: Node) => void;
  /** 進み具合の表示（状態の数ごと）。 */
  progress?: (states: number, queued: number) => void;
  /** 状態がこれを超えたら投げる（測るとき用）。 */
  maxStates?: number;
}

/**
 * 層 layer の、分け前 shard/shards の種から層の中を総当たりする。種は層 layer に入ってくる状態の全部を渡す
 * （どれがこの分け前かはここで決める）。層 0 の種は最初の状態だけ。
 * 不変条件・表示の一致が破れたら、そこまでの経路を付けて投げる。行き止まり（最終結果にも次の層にも行けない状態）も投げる。
 */
export function exploreLayer(
  cfg: Config,
  layer: number,
  seeds: Iterable<Node>,
  opts: LayerOptions,
): LayerResult {
  const { shard, shards } = opts;
  const index = new Map<string, number>();
  /** まだたどっていない状態（たどったら捨てて、メモリを空ける）。 */
  const queue: (Node | undefined)[] = [];
  /** 状態ごとの印：1 = 最終結果か次の層へ行ける（行き止まりでない）、2 = 解散した。 */
  const mark: number[] = [];
  /** 状態ごとの、どこから来たか（経路を見せるため）。種は -1。 */
  const parent = new IntList();
  const parentLabel: string[] = [];
  const from = new IntList();
  const to = new IntList();
  const seedFps: string[] = [];
  const back = new Set<string>();
  const exitSeen = new Set<string>();
  const exits = new Map<number, number>();
  const phases = new Set<string>();
  const events = new Set<string>();
  const effective = new Map<string, Set<string>>();
  const histogram = new Map<string, number>();
  let transitions = 0;

  const visit = (n: Node, fp: string, p: number, label: string): number => {
    let i = index.get(fp);
    if (i === undefined) {
      i = queue.length;
      index.set(fp, i);
      queue.push(n);
      mark.push(n.state.dissolved ? 2 : n.state.phase === "final" ? 1 : 0);
      parent.push(p);
      parentLabel.push(label);
    }
    return i;
  };
  const pathTo = (i: number): string => {
    const steps: string[] = [];
    for (let j = i; j >= 0; j = parent.get(j)) steps.push(parentLabel[j] ?? "?");
    return steps.toReversed().join(" → ");
  };

  for (const n of seeds) {
    if (layerOf(n.state) !== layer) throw new Error(`層 ${layer} の種が層 ${layerOf(n.state)}`);
    const fp = fingerprint(keyOfNode(n));
    if (shardOf(fp, shards) !== shard || index.has(fp)) continue;
    seedFps.push(fp);
    visit(n, fp, -1, `種 ${fp}`);
  }

  for (let i = 0; i < queue.length; i++) {
    const n = queue[i];
    if (!n) throw new Error(`状態 #${i} が無い`);
    queue[i] = undefined;
    const { state: s } = n;
    phases.add(s.phase);
    const h = `${s.phase} r${s.round}`;
    histogram.set(h, (histogram.get(h) ?? 0) + 1);
    if (opts.progress && i > 0 && i % 100_000 === 0) opts.progress(i, queue.length - i);
    if (opts.maxStates !== undefined && queue.length > opts.maxStates)
      throw new Error(`状態が ${opts.maxStates} を超えた：${JSON.stringify([...histogram])}`);
    try {
      for (const { label, kind, next, emit } of successors(n, cfg)) {
        transitions++;
        if (label !== "wait") {
          if (!effective.has(s.phase)) effective.set(s.phase, new Set());
          effective.get(s.phase)?.add(kind);
        }
        for (const e of emit) events.add(e.type);
        const fp = fingerprint(keyOfNode(next));
        const to_ = next.state.dissolved ? layer : layerOf(next.state);
        if (to_ === layer) {
          const j = visit(next, fp, i, label);
          from.push(i);
          to.push(j);
        } else if (to_ > layer) {
          mark[i] = 1;
          if (!exitSeen.has(fp)) {
            exitSeen.add(fp);
            exits.set(to_, (exits.get(to_) ?? 0) + 1);
            opts.onExit(to_, fp, next);
          }
        } else if (to_ === 0 && kind === "backToLobby") {
          back.add(fp);
        } else {
          throw new Error(`${label} で層 ${layer} から層 ${to_} に戻った（ロビーへ以外の後戻り）`);
        }
      }
    } catch (e) {
      throw new Error(
        `[${cfg.name}] 層 ${layer} の ${i} 番目の状態（${h}）：${e instanceof Error ? e.message : String(e)}\n経路：${pathTo(i)}\n状態：${JSON.stringify(s)}`,
        { cause: e },
      );
    }
  }

  // 行き止まりが無い：最終結果か次の層へ行ける状態から逆にたどって、解散していない全状態に届く
  // （ロビーへ戻る遷移は使わない。戻らなくても前へ進めることを確かめる）。
  const states = queue.length;
  const predStart = new Int32Array(states + 1);
  for (let k = 0; k < to.length; k++) predStart[to.get(k) + 1]! += 1;
  for (let k = 0; k < states; k++) predStart[k + 1]! += predStart[k] ?? 0;
  const pred = new Int32Array(to.length);
  const fill = predStart.slice();
  for (let k = 0; k < to.length; k++) pred[fill[to.get(k)]!++] = from.get(k);
  const stack: number[] = [];
  for (let k = 0; k < states; k++) if (mark[k] === 1) stack.push(k);
  while (stack.length) {
    const k = stack.pop() ?? 0;
    for (let e = predStart[k] ?? 0; e < (predStart[k + 1] ?? 0); e++) {
      const p = pred[e] ?? 0;
      if (mark[p] !== 0) continue;
      mark[p] = 1;
      stack.push(p);
    }
  }
  const stuck = mark.indexOf(0);
  if (stuck >= 0)
    throw new Error(
      `[${cfg.name}] 層 ${layer} の状態 #${stuck} から、ロビーへ戻らずに最終結果へ行けない\n経路：${pathTo(stuck)}`,
    );

  return {
    layer,
    shard,
    shards,
    seeds: seedFps,
    visited: [...index.keys()],
    transitions,
    back,
    exits,
    phases,
    events,
    effective,
    histogram,
  };
}

/** 全部の層を、各層 shards 個に分けて、この 1 つの処理の中で順に回す（小さな部屋の確認と、手元での実行に使う）。 */
export function exploreAll(
  cfg: Config,
  shards: number,
  onLayer?: (r: LayerResult) => void,
  log?: (msg: string) => void,
): LayerResult[] {
  const results: LayerResult[] = [];
  const seeds = new Map<number, Node[]>([[0, [initialNode(cfg)]]]);
  for (let layer = 0; layer < layerCount(cfg); layer++) {
    const mine = seeds.get(layer) ?? [];
    seeds.delete(layer);
    for (let shard = 0; shard < (layer === 0 ? 1 : shards); shard++) {
      const r = exploreLayer(cfg, layer, mine, {
        shard,
        shards: layer === 0 ? 1 : shards,
        progress: (n, q) => log?.(`層 ${layer} 分け前 ${shard}：${n} 状態、残り ${q}`),
        onExit: (l, _fp, n) => {
          const xs = seeds.get(l) ?? [];
          xs.push(n);
          seeds.set(l, xs);
        },
      });
      onLayer?.(r);
      results.push(r);
    }
  }
  return results;
}
