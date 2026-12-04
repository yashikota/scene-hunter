import { expect, it } from "vite-plus/test";
import { MemRelay } from "./memRelay";

// シミュレーターを使わず、届くものはすぐ届ける
const immediate = (_: string, fn: () => void) => queueMicrotask(fn);

it("本番の connector で、メモリの Relay を通して announce と購読ができる", async () => {
  const relay = new MemRelay(immediate);
  const a = await relay.connector.connect("https://relay.test/");
  const b = await relay.connector.connect("https://relay.test/");
  const announced: string[] = [];
  b.announced((p, active) => active && announced.push(p));
  const w = a.publish("p/alice", "events");
  const g1 = w.appendGroup();
  g1.writeFrame(new Uint8Array([1]));
  g1.writeFrame(new Uint8Array([2]));
  g1.close();
  const got: number[] = [];
  b.subscribe(
    "p/alice",
    "events",
    { announced: true },
    {
      frame: (bytes) => got.push(...bytes),
      end: () => {},
    },
  );
  await new Promise((r) => setTimeout(r, 50));
  const g2 = w.appendGroup();
  g2.writeFrame(new Uint8Array([3]));
  await new Promise((r) => setTimeout(r, 50));
  expect(announced).toContain("p/alice");
  // 購読した時点の最新のグループ（1, 2）から届く。本番の Relay と同じ
  expect(got).toEqual([1, 2, 3]);
  relay.close();
});
