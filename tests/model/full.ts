// 全部入りの部屋の分けた総当たり（tests/model/full.test.ts）の、部屋の設定・書き出し・読み込み・突き合わせ。
// 分け方は layers.ts、GitHub Actions での回し方は .github/workflows/model-check.yml。
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { appendFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createGunzip, gzipSync } from "node:zlib";
import * as v from "valibot";
import { GmStateSchema } from "../../src/client/game/gmMachine";
import { EVENT_TYPES, PHASES } from "../unit/gameModel";
import { ABILITIES, initialNode, isAbility, MUST, type Config, type Node } from "./graph";
import { exploreLayer, layerCount, shardOf, type LayerResult } from "./layers";

/**
 * 撮り直しの知らせ（redo / undo）は、ターンの間の状態を何倍にも増やすので、大きな部屋では送らない
 * （小さな部屋の「出し直し」「締め切り」で総当たりする。tests/unit/gmMachine.model.test.ts）。
 */
const ALL = ABILITIES.filter((a) => a !== "redo" && a !== "undo");

/**
 * 分けて回す大きな部屋。どの部屋も、最初の状態からたどり着ける状態を全部たどる。
 * 3 人全員に全部の操作を許すと 100 億状態ほどになって回し切れないので、2 つに分けている。
 */
const ROOMS = {
  /** 2 人とも全部の操作。時刻は 30 秒刻み（ヒントの出る間隔、提出待ち、時間切れの後の撮影を細かく踏む）。 */
  two: {
    name: "2 人・全部の操作・30 秒刻み・2 ラウンド",
    players: { a: ALL, b: ALL },
    late: {},
    rounds: 2,
    clock: "steps",
  },
  /**
   * 2 人は全部の操作、3 人目はゲームのどこからでも入れて、出る・離席・戻る・撮る・出す・選ばれる。
   * 3 人目が居ると選択が 3 つまで埋まり、途中参加の人の扱い（そのラウンドには出せない）も 2 ラウンドにまたがって踏む。
   * 時刻は一気に進める（時刻の細かい組み合わせは two で踏む）。
   */
  three: {
    name: "3 人（1 人は途中参加）・時刻は一気・2 ラウンド",
    players: { a: ALL, b: ALL },
    late: { c: ["join", "leave", "away", "back", "shutter", "submit", "pick"] },
    rounds: 2,
    clock: "jump",
  },
} satisfies Record<string, Config>;

const isRoom = (x: string): x is keyof typeof ROOMS => Object.hasOwn(ROOMS, x);

/** SH_MC_ROOM（既定 two）の部屋。 */
export function roomConfig(name = process.env.SH_MC_ROOM ?? "two"): Config {
  if (!isRoom(name)) throw new Error(`知らない部屋 ${name}（${Object.keys(ROOMS).join(", ")}）`);
  return ROOMS[name];
}

const NodeSchema = v.object({ state: GmStateSchema, now: v.number() });

/** 行ごとに gzip して足していく（何百万行を 1 つの文字列にしない）。gzip のメンバーを続けたファイルになる。 */
class GzLines {
  #lines: string[] = [];
  readonly path: string;
  constructor(path: string) {
    this.path = path;
    writeFileSync(path, "");
  }
  push(line: string): void {
    this.#lines.push(line);
    if (this.#lines.length >= 20_000) this.flush();
  }
  flush(): void {
    if (this.#lines.length === 0) return;
    appendFileSync(this.path, gzipSync(`${this.#lines.join("\n")}\n`));
    this.#lines = [];
  }
}

async function* readGzLines(path: string): AsyncGenerator<string> {
  // 1 行も書かなかったファイルは空（gzip のメンバーも無い）
  if (statSync(path).size === 0) return;
  const rl = createInterface({ input: createReadStream(path).pipe(createGunzip()) });
  for await (const line of rl) if (line) yield line;
}

/** dir の下のファイルを全部（下のディレクトリも）。 */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name))
    .toSorted();
}

const shardDir = (dir: string, layer: number, shard: number) => join(dir, `L${layer}-s${shard}`);

/** 層 layer の種のうち、分け前 shard/shards のもの（手前の層の分け前が書き出した exits-L{layer} から）。 */
async function readSeeds(dir: string, layer: number, shard: number, shards: number) {
  const seeds: Node[] = [];
  const fps: string[] = [];
  for (const path of filesUnder(dir).filter((p) => p.endsWith(`/exits-L${layer}.jsonl.gz`))) {
    for await (const line of readGzLines(path)) {
      const tab = line.indexOf("\t");
      const fp = line.slice(0, tab);
      if (shardOf(fp, shards) !== shard) continue;
      seeds.push(v.parse(NodeSchema, JSON.parse(line.slice(tab + 1))));
      fps.push(fp);
    }
  }
  return { seeds, fps };
}

const ResultSchema = v.object({
  config: v.string(),
  layer: v.number(),
  shard: v.number(),
  shards: v.number(),
  seeds: v.number(),
  states: v.number(),
  transitions: v.number(),
  exits: v.record(v.string(), v.number()),
  back: v.number(),
  phases: v.array(v.string()),
  events: v.array(v.string()),
  effective: v.record(v.string(), v.array(v.string())),
  histogram: v.record(v.string(), v.number()),
  seconds: v.number(),
});
type ResultFile = v.InferOutput<typeof ResultSchema>;

/** 1 つの分け前の書き出しを始める。exits は層を上げる遷移の行き先ごとに書く。 */
function shardWriter(dir: string, layer: number, shard: number) {
  const out = shardDir(dir, layer, shard);
  mkdirSync(out, { recursive: true });
  /** 行き先の層ごとに、種（指紋と状態）と、突き合わせ用の指紋だけ。 */
  const exits = new Map<number, [GzLines, GzLines]>();
  return {
    onExit(to: number, fp: string, n: Node) {
      let w = exits.get(to);
      if (!w) {
        w = [
          new GzLines(join(out, `exits-L${to}.jsonl.gz`)),
          new GzLines(join(out, `exitfps-L${to}.txt.gz`)),
        ];
        exits.set(to, w);
      }
      w[0].push(`${fp}\t${JSON.stringify(n)}`);
      w[1].push(fp);
    },
    finish(cfg: Config, r: LayerResult, seconds: number) {
      for (const ws of exits.values()) for (const w of ws) w.flush();
      const list = (name: string, xs: Iterable<string>) => {
        const w = new GzLines(join(out, name));
        for (const x of xs) w.push(x);
        w.flush();
      };
      list("seeds.txt.gz", r.seeds);
      list("visited.txt.gz", r.visited);
      list("back.txt.gz", r.back);
      const result: ResultFile = {
        config: cfg.name,
        layer,
        shard,
        shards: r.shards,
        seeds: r.seeds.length,
        states: r.visited.length,
        transitions: r.transitions,
        exits: Object.fromEntries([...r.exits].map(([l, n]) => [String(l), n])),
        back: r.back.size,
        phases: [...r.phases],
        events: [...r.events],
        effective: Object.fromEntries([...r.effective].map(([p, xs]) => [p, [...xs]])),
        histogram: Object.fromEntries(r.histogram),
        seconds,
      };
      writeFileSync(join(out, "result.json"), JSON.stringify(result, null, 2));
    },
  };
}

/**
 * 指紋の集合。JavaScript の Set は 2^24（約 1,677 万）個までしか入らないので、指紋の先頭 2 文字で 256 個の Set に分ける。
 */
class FpSet {
  #parts = new Map<string, Set<string>>();
  #size = 0;
  get size(): number {
    return this.#size;
  }
  add(fp: string): void {
    const k = fp.slice(0, 2);
    let part = this.#parts.get(k);
    if (!part) {
      part = new Set();
      this.#parts.set(k, part);
    }
    if (part.has(fp)) return;
    part.add(fp);
    this.#size++;
  }
  has(fp: string): boolean {
    return this.#parts.get(fp.slice(0, 2))?.has(fp) ?? false;
  }
  *[Symbol.iterator](): Generator<string> {
    for (const part of this.#parts.values()) yield* part;
  }
}

async function readSet(paths: string[]): Promise<FpSet> {
  const set = new FpSet();
  for (const p of paths) for await (const line of readGzLines(p)) set.add(line);
  return set;
}

/**
 * 全部の層・全部の分け前の書き出しを突き合わせる。覆い切れていなければ（分け前の抜け、種の取りこぼし、
 * 層 0 でたどっていないロビーへの戻り先、踏んでいないフェーズ・イベント・操作）その説明を problems に入れる。
 */
export async function merge(dir: string, cfg: Config) {
  const problems: string[] = [];
  const files = filesUnder(dir);
  const results: (ResultFile & { dir: string })[] = [];
  for (const p of files.filter((f) => f.endsWith("/result.json"))) {
    const r = v.parse(ResultSchema, JSON.parse(readFileSync(p, "utf8")));
    if (r.config !== cfg.name) problems.push(`${p} は別の部屋（${r.config}）の結果`);
    results.push({ ...r, dir: p.slice(0, -"/result.json".length) });
  }
  const layers = layerCount(cfg);
  const rows: string[] = [];
  let transitions = 0;
  for (let layer = 0; layer < layers; layer++) {
    const mine = results.filter((r) => r.layer === layer);
    const shards = mine[0]?.shards ?? 0;
    if (mine.length === 0) {
      problems.push(`層 ${layer} の結果が無い`);
      continue;
    }
    for (let s = 0; s < shards; s++) {
      const n = mine.filter((r) => r.shard === s && r.shards === shards).length;
      if (n !== 1) problems.push(`層 ${layer} の分け前 ${s}/${shards} の結果が ${n} 個`);
    }
    if (mine.length !== shards)
      problems.push(`層 ${layer} の結果が ${mine.length} 個（分け前は ${shards}）`);
    // 種：手前の層が書き出した行き先（重複を除く）を、分け前たちがちょうど一度ずつたどった
    const seeds = await readSet(mine.map((r) => join(r.dir, "seeds.txt.gz")));
    const seedCount = mine.reduce((a, r) => a + r.seeds, 0);
    if (seedCount !== seeds.size) problems.push(`層 ${layer} で同じ種を 2 つの分け前がたどった`);
    if (layer > 0) {
      const want = await readSet(files.filter((f) => f.endsWith(`/exitfps-L${layer}.txt.gz`)));
      const missing = [...want].filter((fp) => !seeds.has(fp));
      if (missing.length > 0)
        problems.push(`層 ${layer} の種 ${missing.length} 個をどの分け前もたどっていない`);
      const extra = [...seeds].filter((fp) => !want.has(fp));
      if (extra.length > 0)
        problems.push(`層 ${layer} に、どこからも来ない種が ${extra.length} 個`);
    } else if (seeds.size !== 1) {
      problems.push(`層 0 の種が ${seeds.size} 個（最初の状態の 1 つのはず）`);
    }
    const states = mine.reduce((a, r) => a + r.states, 0);
    const tr = mine.reduce((a, r) => a + r.transitions, 0);
    transitions += tr;
    const slowest = Math.max(...mine.map((r) => r.seconds));
    const hist = new Map<string, number>();
    for (const r of mine)
      for (const [k, n] of Object.entries(r.histogram)) hist.set(k, (hist.get(k) ?? 0) + n);
    rows.push(
      `| ${layer} | ${[...hist.keys()].join(", ")} | ${shards} | ${seeds.size.toLocaleString("en")} | ${states.toLocaleString("en")} | ${tr.toLocaleString("en")} | ${Math.round(slowest)} |`,
    );
  }

  // ロビーへ戻る遷移の行き先は、どれも層 0 でたどった状態
  const layer0 = await readSet(
    results.filter((r) => r.layer === 0).map((r) => join(r.dir, "visited.txt.gz")),
  );
  const back = await readSet(results.map((r) => join(r.dir, "back.txt.gz")));
  const unvisited = [...back].filter((fp) => !layer0.has(fp));
  if (unvisited.length > 0)
    problems.push(`ロビーへ戻った先のうち ${unvisited.length} 個を層 0 でたどっていない`);

  // 網羅：全フェーズ、全イベント、各フェーズで効くはずの操作
  const phases = new Set(results.flatMap((r) => r.phases));
  const events = new Set(results.flatMap((r) => r.events));
  for (const p of PHASES) if (!phases.has(p)) problems.push(`フェーズ ${p} を踏んでいない`);
  for (const e of EVENT_TYPES) if (!events.has(e)) problems.push(`イベント ${e} を流していない`);
  const can = new Set([...Object.values(cfg.players), ...Object.values(cfg.late)].flat());
  for (const p of PHASES) {
    const got = new Set(results.flatMap((r) => r.effective[p] ?? []));
    // その部屋の誰もできない操作は、効かなくてよい
    const never = MUST[p].filter((a) => !got.has(a) && (!isAbility(a) || can.has(a)));
    if (never.length > 0) problems.push(`${p} で一度も効かなかった操作：${never.join(", ")}`);
  }

  // 分け前どうしで重なった状態を除いた、異なる状態の数
  const distinct = await readSet(results.map((r) => join(r.dir, "visited.txt.gz")));
  const total = results.reduce((a, r) => a + r.states, 0);
  const summary = [
    `## ${cfg.name} の総当たり`,
    "",
    problems.length === 0
      ? `最初の状態からたどり着ける状態を全部たどった：**${distinct.size.toLocaleString("en")} 状態**（分け前の重なりを含めると ${total.toLocaleString("en")}）、${transitions.toLocaleString("en")} 遷移。`
      : `**覆い切れていない**：\n\n${problems.map((p) => `- ${p}`).join("\n")}`,
    "",
    "| 層 | フェーズ | 分け前 | 種 | 状態 | 遷移 | 一番遅い分け前（秒） |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    `ロビーへ戻った先：${back.size.toLocaleString("en")} 個（どれも層 0 でたどった：${unvisited.length === 0 ? "はい" : "いいえ"}）`,
  ].join("\n");
  return { problems, summary, distinct: distinct.size, transitions };
}

/** 層 layer の分け前 shard/shards を回して、dir に書き出す（層 0 の種は最初の状態、ほかは手前の層の書き出しから）。 */
export async function runShard(
  cfg: Config,
  dir: string,
  layer: number,
  shard: number,
  shards: number,
): Promise<LayerResult> {
  const t0 = performance.now();
  const seeds =
    layer === 0 ? [initialNode(cfg)] : (await readSeeds(dir, layer, shard, shards)).seeds;
  const w = shardWriter(dir, layer, shard);
  const log = join(shardDir(dir, layer, shard), "progress.log");
  const r = exploreLayer(cfg, layer, seeds, {
    shard,
    shards,
    onExit: w.onExit,
    progress: (n, q) =>
      appendFileSync(log, `${Math.round((performance.now() - t0) / 1000)}s ${n} 状態、残り ${q}\n`),
  });
  const seconds = (performance.now() - t0) / 1000;
  w.finish(cfg, r, seconds);
  console.info(
    `[${cfg.name}] 層 ${layer} 分け前 ${shard}/${shards}：種 ${r.seeds.length}、${r.visited.length} 状態、${r.transitions} 遷移、${Math.round(seconds)} 秒`,
  );
  return r;
}
