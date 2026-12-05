// 大きな部屋（full.ts の ROOMS）の、層と分け前に分けた総当たり（docs/verification.md）。
// `pnpm model` で回す。GitHub Actions（.github/workflows/model-check.yml）では層ごとに分け前を並べて回し、最後に突き合わせる。
//
//   SH_MC_LAYER=1 SH_MC_SHARD=3/16 pnpm model  # 層 1 の、16 に分けた 3 番目だけ（手前の層の書き出しを SH_MC_DIR から読む）
//   SH_MC_MERGE=1 pnpm model                   # 全部の分け前の書き出しを突き合わせて、覆い切れたかを確かめる
//   SH_MC_SHARDS=4 pnpm model                  # 全部の層をこの 1 つの処理で順に（各層を 4 つに分けて）回して突き合わせる
//
// 部屋は SH_MC_ROOM（two か three、既定 two）。書き出しは SH_MC_DIR（既定 .model-check）。
import { appendFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { layerCount } from "./layers";
import { merge, roomConfig, runShard } from "./full";

const dir = process.env.SH_MC_DIR ?? ".model-check";
const cfg = roomConfig();
const DAY = 24 * 60 * 60 * 1000;

async function check(): Promise<void> {
  const { problems, summary } = await merge(dir, cfg);
  writeFileSync(join(dir, "summary.md"), `${summary}\n`);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  console.info(summary);
  expect(problems, "覆い切れていない").toEqual([]);
}

const mode = process.env.SH_MC_MERGE ? "merge" : process.env.SH_MC_LAYER ? "layer" : "all";
const layer = Number(process.env.SH_MC_LAYER ?? 0);
const [shard = 0, shards = 1] = (process.env.SH_MC_SHARD ?? "0/1").split("/").map(Number);
const allShards = Number(process.env.SH_MC_SHARDS ?? 1);

describe(`${cfg.name} の総当たり`, () => {
  it.runIf(mode === "merge")("全部の分け前を合わせて、たどり着ける状態を覆い切った", check, DAY);

  it.runIf(mode === "layer")(
    `層 ${layer} の分け前 ${shard}/${shards}：不変条件・表示の一致・行き止まりの無さ`,
    async () => {
      const r = await runShard(cfg, dir, layer, shard, shards);
      expect(r.visited.length, "たどった状態").toBeGreaterThanOrEqual(r.seeds.length);
    },
    DAY,
  );

  it.runIf(mode === "all")(
    `全部の層（各 ${allShards} 分け）：不変条件・表示の一致・行き止まりの無さ、覆い切った`,
    async () => {
      rmSync(dir, { recursive: true, force: true });
      for (let l = 0; l < layerCount(cfg); l++)
        for (let s = 0; s < (l === 0 ? 1 : allShards); s++)
          await runShard(cfg, dir, l, s, l === 0 ? 1 : allShards);
      await check();
    },
    DAY,
  );
});
