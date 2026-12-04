// @vitest-environment happy-dom
import { act, render } from "@testing-library/react";
import { createElement, StrictMode, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { useCamera, type CameraState } from "../../src/client/photo/useCamera";
import { SEEDS } from "./scenario";
import { Rng } from "./sim";

// カメラの DST。useCamera（本物）を React で動かし、ブラウザのカメラまわりを偽物にして、
// 起動・取りやめ（アンマウント、StrictMode の二重実行、retry）・撮影・権限の失敗の順番をシードで変える。
// 偽物はブラウザの仕様（と Safari で見た振る舞い）どおりに動く：
// - video.srcObject を替えると、待っている play() はすべて AbortError で中断される（HTML の load algorithm）
// - pause() でも待っている play() は AbortError
// - 止めたトラックや映像の無い video を写すと、toBlob は null（Safari で見た）
// - getUserMedia と play() がいつ終わるかはシードで決める
// Safari のスレッドで見つかった「取りやめた起動が、後の起動の video に触って中断させる」競合はここで拾える。

// ---- 偽のカメラ ----

class FakeTrack {
  live = true;
  readonly id: number;
  constructor(id: number) {
    this.id = id;
  }
  stop(): void {
    this.live = false;
  }
}

class FakeStream {
  readonly track: FakeTrack;
  constructor(track: FakeTrack) {
    this.track = track;
  }
  getTracks(): FakeTrack[] {
    return [this.track];
  }
}

interface Pending {
  label: string;
  run: () => void;
}

class Media {
  readonly rng: Rng;
  readonly pending: Pending[] = [];
  readonly tracks: FakeTrack[] = [];
  /** 権限を拒まれている。 */
  denied = false;
  /** getUserMedia がときどき NotReadableError（ほかのアプリが使用中など）になる確からしさ。 */
  busy = 0;
  log: string[] = [];

  constructor(seed: number) {
    this.rng = new Rng(seed);
  }

  later(label: string, run: () => void): void {
    this.pending.push({ label, run });
  }

  /** 待っているもののうち、シードで選んだ 1 つを終わらせる。 */
  resolveOne(): boolean {
    if (this.pending.length === 0) return false;
    const p = this.rng.pick(this.pending);
    this.pending.splice(this.pending.indexOf(p), 1);
    this.log.push(`resolve ${p.label}`);
    p.run();
    return true;
  }

  getUserMedia = (): Promise<FakeStream> =>
    new Promise((resolve, reject) => {
      this.later("getUserMedia", () => {
        if (this.denied)
          return reject(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
        if (this.rng.chance(this.busy))
          return reject(Object.assign(new Error("busy"), { name: "NotReadableError" }));
        const t = new FakeTrack(this.tracks.length);
        this.tracks.push(t);
        resolve(new FakeStream(t));
      });
    });

  get liveTracks(): number {
    return this.tracks.filter((t) => t.live).length;
  }
}

interface VideoState {
  src: FakeStream | null;
  playing: boolean;
  plays: { resolve: () => void; reject: (e: unknown) => void }[];
}

let media: Media;
const videos = new WeakMap<HTMLVideoElement, VideoState>();
const stateOf = (v: HTMLVideoElement): VideoState => {
  let s = videos.get(v);
  if (!s) videos.set(v, (s = { src: null, playing: false, plays: [] }));
  return s;
};
const abort = () => Object.assign(new Error("The operation was aborted."), { name: "AbortError" });

function installFakes(): () => void {
  const proto = HTMLVideoElement.prototype as unknown as Record<string, unknown>;
  const saved = ["srcObject", "play", "pause", "videoWidth", "videoHeight"].map(
    (k) => [k, Object.getOwnPropertyDescriptor(proto, k)] as const,
  );
  Object.defineProperty(proto, "srcObject", {
    configurable: true,
    get(this: HTMLVideoElement) {
      return stateOf(this).src;
    },
    set(this: HTMLVideoElement, v: FakeStream | null) {
      const s = stateOf(this);
      // load algorithm：待っている play() はすべて AbortError
      for (const p of s.plays.splice(0)) p.reject(abort());
      s.src = v;
      s.playing = false;
    },
  });
  Object.defineProperty(proto, "play", {
    configurable: true,
    value(this: HTMLVideoElement) {
      const s = stateOf(this);
      return new Promise<void>((resolve, reject) => {
        if (!s.src)
          return reject(Object.assign(new Error("no source"), { name: "NotSupportedError" }));
        const src = s.src;
        const entry = { resolve, reject };
        s.plays.push(entry);
        media.later("play", () => {
          const i = s.plays.indexOf(entry);
          if (i < 0) return; // 中断済み
          s.plays.splice(i, 1);
          if (s.src !== src) return reject(abort());
          s.playing = true;
          resolve();
        });
      });
    },
  });
  Object.defineProperty(proto, "pause", {
    configurable: true,
    value(this: HTMLVideoElement) {
      const s = stateOf(this);
      for (const p of s.plays.splice(0)) p.reject(abort());
      s.playing = false;
    },
  });
  const size = (n: number) => ({
    configurable: true,
    get(this: HTMLVideoElement) {
      const s = stateOf(this);
      return s.playing && s.src?.track.live ? n : 0;
    },
  });
  Object.defineProperty(proto, "videoWidth", size(1920));
  Object.defineProperty(proto, "videoHeight", size(1080));

  const cproto = HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
  const savedCanvas = ["getContext", "toBlob"].map(
    (k) => [k, Object.getOwnPropertyDescriptor(cproto, k)] as const,
  );
  // 写した映像が本物か（映っている video を写したか）を canvas に覚える
  const drawn = new WeakMap<HTMLCanvasElement, boolean>();
  Object.defineProperty(cproto, "getContext", {
    configurable: true,
    value(this: HTMLCanvasElement) {
      const draw = (src: unknown) => {
        if (src instanceof HTMLVideoElement) drawn.set(this, src.videoWidth > 0);
        else if (src instanceof HTMLCanvasElement) drawn.set(this, drawn.get(src) ?? false);
      };
      return { drawImage: draw };
    },
  });
  Object.defineProperty(cproto, "toBlob", {
    configurable: true,
    value(this: HTMLCanvasElement, cb: (b: Blob | null) => void) {
      const ok = drawn.get(this) ?? false;
      media.later("toBlob", () =>
        cb(ok && this.width > 0 ? new Blob(["jpeg"], { type: "image/jpeg" }) : null),
      );
    },
  });

  const nav = globalThis.navigator as unknown as { mediaDevices?: unknown };
  const savedMd = Object.getOwnPropertyDescriptor(nav, "mediaDevices");
  Object.defineProperty(nav, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: () => media.getUserMedia() },
  });

  return () => {
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(proto, k, d);
      else delete proto[k];
    }
    for (const [k, d] of savedCanvas) {
      if (d) Object.defineProperty(cproto, k, d);
      else delete cproto[k];
    }
    if (savedMd) Object.defineProperty(nav, "mediaDevices", savedMd);
    else delete (nav as Record<string, unknown>).mediaDevices;
  };
}

// ---- 画面 ----

interface Probe {
  state: CameraState;
  video: HTMLVideoElement | null;
  retry: () => void;
  capture: () => Promise<Blob>;
}

function Camera({ probe }: { probe: Probe }) {
  const cam = useCamera();
  useEffect(() => {
    probe.state = cam.state;
    probe.video = cam.videoRef.current;
    probe.retry = cam.retry;
    probe.capture = cam.capture;
  });
  return createElement("video", { ref: cam.videoRef });
}

// ---- 回す ----

interface CameraProfile {
  name: string;
  strict: boolean;
  /** 権限の拒否を混ぜる。 */
  denials: boolean;
  /** 使用中（NotReadableError）の確からしさ。 */
  busy: number;
}

const PROFILES: CameraProfile[] = [
  { name: "StrictMode（開発と同じ二重実行）", strict: true, denials: false, busy: 0 },
  { name: "本番と同じ（StrictMode なし）", strict: false, denials: false, busy: 0 },
  { name: "権限の拒否と許可", strict: true, denials: true, busy: 0 },
  { name: "カメラが使用中のことがある", strict: false, denials: false, busy: 0.3 },
];

async function settle(): Promise<void> {
  // 待っているものを、シードで選んだ順にすべて終わらせる
  for (let i = 0; i < 1000; i++) {
    await act(async () => {
      await Promise.resolve();
    });
    if (!media.resolveOne()) {
      await act(async () => {
        await Promise.resolve();
      });
      if (media.pending.length === 0) return;
    }
  }
  throw new Error("終わらない");
}

async function runCamera(seed: number, profile: CameraProfile): Promise<void> {
  media = new Media(seed);
  media.busy = profile.busy;
  const rng = media.rng;
  const probe: Probe = {
    state: "starting",
    video: null,
    retry: () => {},
    capture: async () => new Blob(),
  };
  const el = () => createElement(Camera, { probe });
  let mounted: { unmount(): void } | null = null;
  const mount = () => {
    const container = document.createElement("div");
    mounted = render(profile.strict ? createElement(StrictMode, null, el()) : el(), { container });
  };
  const captured = new Set<number>();
  let lastCaptureOk = true;

  const check = (where: string) => {
    // 落ち着いた（待っているものが無い）ときに確かめる
    const v = probe.video;
    if (!mounted) {
      expect(media.liveTracks, `${where}：画面を離れたのにカメラが点いたまま`).toBe(0);
      return;
    }
    expect(media.liveTracks, `${where}：カメラのトラックが 2 本以上点いている`).toBeLessThanOrEqual(
      1,
    );
    if (probe.state === "ready" && !captured.has(attempt)) {
      const s = v ? stateOf(v) : null;
      expect(
        s?.src?.track.live,
        `${where}：ready なのに映像が無い（${v?.constructor.name} ${s?.src ? "映像あり" : "映像なし"}）`,
      ).toBe(true);
      expect(s?.playing, `${where}：ready なのに再生されていない`).toBe(true);
    }
    if (probe.state === "starting") expect.fail(`${where}：落ち着いたのに starting のまま`);
    if (!profile.denials && profile.busy === 0 && !captured.has(attempt)) {
      // 失敗を混ぜていないなら、撮った後でない限り ready になっているはず
      expect(probe.state, `${where}：カメラは使えるのに ${probe.state}`).toBe("ready");
    }
  };

  let attempt = 0;
  mount();
  await settle();
  check("起動");
  for (let step = 0; step < 25; step++) {
    const op = rng.int(7);
    // 操作の途中で、待っているものをいくつか先に終わらせる（操作と終わりの順番が混ざる）
    const early = rng.int(3);
    if (op === 0 && mounted) {
      media.log.push("unmount");
      act(() => mounted!.unmount());
      mounted = null;
    } else if (op === 1 && !mounted) {
      media.log.push("mount");
      attempt++;
      act(() => mount());
    } else if (op === 2 && mounted) {
      media.log.push("retry");
      attempt++;
      act(() => probe.retry());
    } else if (op === 3 && mounted && probe.state === "ready") {
      media.log.push("capture");
      captured.add(attempt);
      const p = probe.capture().then(
        () => (lastCaptureOk = true),
        (e: unknown) => {
          lastCaptureOk = false;
          media.log.push(`capture failed: ${String(e)}`);
        },
      );
      await settle();
      await p;
      expect(lastCaptureOk, "ready のときに撮ったのに JPEG にできなかった").toBe(true);
      expect(media.liveTracks, "撮った後もカメラが点いたまま").toBe(0);
    } else if (op === 6 && mounted && probe.state === "ready") {
      // シャッターの連打：2 回とも同じ写真になり、失敗しない
      media.log.push("capture×2");
      captured.add(attempt);
      const a = probe.capture();
      const b = probe.capture();
      await settle();
      const [x, y] = await Promise.all([a, b]);
      expect(y, "連打の 2 回目が別の写真になった").toBe(x);
    } else if (op === 4 && profile.denials) {
      media.denied = !media.denied;
      media.log.push(`denied=${media.denied}`);
    } else if (op === 5 && mounted) {
      // 素早く 2 回 retry（ボタンの連打）
      media.log.push("retry×2");
      attempt += 2;
      act(() => probe.retry());
      act(() => probe.retry());
    }
    for (let i = 0; i < early; i++) {
      await act(async () => {
        media.resolveOne();
      });
    }
    if (rng.chance(0.5)) {
      await settle();
      check(`操作 ${step}`);
    }
  }
  await settle();
  check("最後");
  if (mounted) act(() => mounted!.unmount());
  mounted = null;
  await settle();
  check("後片付け");
}

let restore: (() => void) | undefined;
beforeEach(() => {
  restore = installFakes();
});
afterEach(() => {
  restore?.();
});

for (const profile of PROFILES) {
  describe(`DST カメラ：${profile.name}`, () => {
    it.each(SEEDS)("seed %i", { timeout: 60_000 }, async (seed) => {
      try {
        await runCamera(seed, profile);
      } catch (e) {
        throw new Error(
          `[カメラ ${profile.name}] seed ${seed}: ${(e as Error).message}\n再現: SH_DST_SEED=${seed} pnpm dst\n直前の出来事: ${media.log.slice(-20).join(" / ")}`,
          { cause: e },
        );
      }
    });
  });
}
