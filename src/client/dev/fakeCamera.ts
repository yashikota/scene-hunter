// 開発用：本物のカメラの代わりに、canvas に描いた映像を流す。
// 本物の Safari の e2e（tests/safari）は、Chromium の --use-fake-device-for-media-stream のような起動時の差し替えができない。
// ページに後から getUserMedia を差し替えても、void dev が依存を最適化し直してページを読み直すと外れてしまうので、
// localStorage（読み直しても残る）の印を見て、アプリの側で差し替える。import.meta.env.DEV のときだけ使う。

const KEY = "sh:e2e:fake-camera";

export function fakeCameraEnabled(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

/** 緑の地に時刻を描き続ける 640×480 の映像。起動のたびに別の canvas を使う。 */
export function fakeCameraStream(): MediaStream {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 480;
  const ctx = canvas.getContext("2d");
  const draw = () => {
    if (!ctx) return;
    ctx.fillStyle = "#00a040";
    ctx.fillRect(0, 0, 640, 480);
    ctx.fillStyle = "#fff";
    ctx.fillText(String(Date.now()), 20, 30);
  };
  draw();
  const timer = setInterval(draw, 100);
  const stream = canvas.captureStream(10);
  // 止めたら描くのもやめる（track.stop() では ended が来ないので、stop を包む）
  for (const track of stream.getTracks()) {
    const stop = track.stop.bind(track);
    track.stop = () => {
      clearInterval(timer);
      stop();
    };
  }
  return stream;
}
