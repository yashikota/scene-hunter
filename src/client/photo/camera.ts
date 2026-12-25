import { isRecord } from "../../shared/guards";
import { fitWithin } from "./encode";

export type CameraError = "denied" | "unavailable";

function toCameraError(e: unknown): CameraError {
  const name = isRecord(e) ? e["name"] : undefined;
  return name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unavailable";
}

/**
 * 背面カメラを優先して起動し、video に映す。失敗は例外にせず error で返す。
 * signal が中断されていたら（StrictMode の二重実行、アンマウント、retry で取りやめた起動）、取れたトラックを止めて
 * video には触らない。触ると、あとから始めた起動の映像を外したり、その video.play() を AbortError で中断させたりする
 * （tests/dst/camera.test.ts で拾える。Safari で見えていた症状）。
 */
export async function startCamera(
  video: Pick<HTMLVideoElement, "srcObject" | "play">,
  signal?: AbortSignal,
): Promise<{ stop(): void } | { error: CameraError }> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
  } catch (e) {
    return { error: toCameraError(e) };
  }
  if (signal?.aborted) {
    for (const t of stream.getTracks()) t.stop();
    return { error: "unavailable" };
  }
  const stop = () => {
    for (const t of stream.getTracks()) t.stop();
    // 先に止めた起動（StrictMode の二重実行など）が、あとから映した映像を外さないようにする
    if (video.srcObject === stream) video.srcObject = null;
  };
  video.srcObject = stream;
  // A browser can leave play() pending indefinitely (e.g. when its window
  // went into the background). Once permission was granted and the stream
  // acquired, bound this wait and release the track on cancellation. Do not
  // time out the user's permission prompt above.
  let interrupt: () => void = () => {};
  const interrupted = new Promise<CameraError>((resolve) => {
    interrupt = () => resolve("unavailable");
  });
  const timer = setTimeout(interrupt, 15_000);
  signal?.addEventListener("abort", interrupt, { once: true });
  try {
    const error = await Promise.race([video.play().then(() => null, toCameraError), interrupted]);
    if (error || signal?.aborted) {
      stop();
      return { error: error ?? "unavailable" };
    }
  } catch (e) {
    stop();
    return { error: toCameraError(e) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", interrupt);
  }
  return { stop };
}

/**
 * 写した画素は JPEG にするために読み戻す（encodeJpeg）。読み戻す canvas は willReadFrequently で CPU に置く。
 * GPU の canvas から読み戻す処理を避けられるうえ、GitHub Actions の macOS（Safari 27.2）では GPU の canvas を
 * 読み戻せない（getImageData / toBlob / toDataURL が失敗する）ため、e2e でも本番と同じ経路を通せる。
 */
const READBACK_CANVAS: CanvasRenderingContext2DSettings = { willReadFrequently: true };

/** いまの映像を、長辺 1280 px に収めた canvas に写し取る。 */
export function captureFrame(video: HTMLVideoElement): {
  canvas: HTMLCanvasElement;
  w: number;
  h: number;
} {
  const { w, h } = fitWithin(video.videoWidth, video.videoHeight);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d", READBACK_CANVAS)?.drawImage(video, 0, 0, w, h);
  return { canvas, w, h };
}
