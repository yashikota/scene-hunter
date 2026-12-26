import { useCallback, useEffect, useRef, useState } from "react";
import { captureFrame, startCamera, type CameraError } from "./camera";
import { encodeJpeg } from "./encode";

export type CameraState = "starting" | "ready" | CameraError;

/**
 * video に映すカメラを起動し、アンマウントと撮影のあとにトラックを止める。
 * capture は映像を JPEG にして返し、カメラを止める（もう一度使うなら retry）。
 */
export function useCamera() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** 起動の結果と、それが何回目の起動か。 */
  const [settled, setSettled] = useState<{ attempt: number; state: CameraState } | null>(null);
  // 前の起動の結果は使わない。effect で starting に戻すと、retry の直後の描画でまだ ready に見えて、
  // 映っていないのにシャッターが一瞬押せてしまう（押しても何も起きない）
  const state = settled?.attempt === attempt ? settled.state : "starting";

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const controller = new AbortController();
    void startCamera(video, controller.signal).then((r) => {
      if ("error" in r) {
        if (!controller.signal.aborted) setSettled({ attempt, state: r.error });
        return;
      }
      if (controller.signal.aborted) {
        r.stop();
        return;
      }
      stopRef.current = r.stop;
      setSettled({ attempt, state: "ready" });
    });
    return () => {
      controller.abort();
      stopRef.current?.();
      stopRef.current = null;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  /** 撮影中か、撮り終えた写真（カメラは止めてある）。retry するまでは、もう一度押しても同じ写真を返す。 */
  const shotRef = useRef<Promise<Blob> | null>(null);
  useEffect(() => {
    shotRef.current = null;
  }, [attempt]);

  const capture = useCallback((): Promise<Blob> => {
    // シャッターの連打：止めたカメラを写すと JPEG にできない（Safari の toBlob は null）ので、最初の 1 枚を返す
    if (shotRef.current) return shotRef.current;
    const video = videoRef.current;
    if (!video) return Promise.reject(new Error("camera is not mounted"));
    const shot = (async () => {
      const { canvas, w, h } = captureFrame(video);
      const blob = await encodeJpeg(canvas, w, h);
      stopRef.current?.();
      stopRef.current = null;
      return blob;
    })();
    shotRef.current = shot;
    // 失敗したら、もう一度撮れるようにする
    shot.catch(() => {
      if (shotRef.current === shot) shotRef.current = null;
    });
    return shot;
  }, []);

  return { videoRef, state, retry, capture };
}
