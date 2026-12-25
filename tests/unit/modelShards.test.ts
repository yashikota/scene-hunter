// 大きな部屋の分けた総当たり（tests/model）の書き出し・読み込み・突き合わせを、小さな部屋で通しで確かめる。
// 分けずにたどった状態とちょうど同じ数になり、突き合わせで何も抜けていないこと、抜けがあれば見つけること。
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import type { Config } from "../model/graph";
import { layerCount } from "../model/layers";
import { exploreAll } from "../model/layers";
import { merge, runShard } from "../model/full";

const cfg: Config = {
  name: "通し",
  players: {
    a: ["shutter", "submit", "resubmit", "redo", "undo", "valid", "invalid", "pick", "leave"],
    b: ["rename", "shutter", "submit", "away", "back"],
  },
  late: { c: ["join"] },
  rounds: 2,
  clock: "jump",
};
const dir = mkdtempSync(join(tmpdir(), "sh-model-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("層と分け前に分けた総当たりの書き出しと突き合わせ", () => {
  it("ファイルを通して分け前ごとに回しても、分けずにたどった状態と同じ数になり、突き合わせが通る", async () => {
    for (let layer = 0; layer < layerCount(cfg); layer++) {
      const shards = layer === 0 ? 1 : 3;
      for (let s = 0; s < shards; s++) await runShard(cfg, dir, layer, s, shards);
    }
    const { problems, distinct, summary } = await merge(dir, cfg);
    expect(problems).toEqual([]);
    const whole = new Set(exploreAll(cfg, 1).flatMap((r) => r.visited));
    expect(distinct).toBe(whole.size);
    expect(summary).toContain(whole.size.toLocaleString("en"));
  }, 120_000);

  it("分け前が 1 つ欠けたら、突き合わせで見つかる", async () => {
    rmSync(join(dir, "L4-s1"), { recursive: true, force: true });
    const { problems } = await merge(dir, cfg);
    expect(problems).toContain("層 4 の分け前 1/3 の結果が 0 個");
    expect(
      problems.some((p) => p.startsWith("層 4 の種") && p.includes("どの分け前もたどっていない")),
    ).toBe(true);
  });
});
