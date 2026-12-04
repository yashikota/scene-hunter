import { describe, it } from "vite-plus/test";
import { PROFILES } from "./profiles";
import { Room } from "./room";
import { SEEDS } from "./scenario";

// 組み合わせごとに、たくさんのシードで遊ぶ。毎歩、壊れてはいけないことを確かめ、
// 遊び終えたら障害を止めて、生きている全員の画面が GM と同じになることを確かめる。
// 落ちたら SH_DST_SEED=<seed> と SH_DST_PROFILE=<名前の一部> で同じ順番を再現できる。

const only = process.env.SH_DST_PROFILE;

for (const profile of PROFILES.filter((p) => !only || p.name.includes(only))) {
  describe(`DST：${profile.name}`, () => {
    it.each(SEEDS)("seed %i", { timeout: 120_000 }, async (seed) => {
      const room = new Room(seed, profile);
      try {
        await room.setup();
        await room.playAll();
        await room.converge();
      } catch (e) {
        const tail = room.log.slice(-40).join("\n");
        throw new Error(
          `[${profile.name}] seed ${seed}: ${(e as Error).message}\n再現: SH_DST_SEED=${seed} SH_DST_PROFILE='${profile.name}' pnpm dst\n直前の出来事:\n${tail}`,
          { cause: e },
        );
      } finally {
        if (process.env.SH_DST_DUMP) (await import("node:fs")).writeFileSync(process.env.SH_DST_DUMP, room.log.join("\n"));
        room.dispose();
      }
    });
  });
}
