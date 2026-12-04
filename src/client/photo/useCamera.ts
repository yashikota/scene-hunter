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
  const [state, setState] = useState<CameraState>("starting");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const controller = new AbortController();
    setState("starting");
    void startCamera(video, controller.signal).then((r) => {
      if ("error" in r) {
        if (!controller.signal.aborted) setState(r.error);
        return;
      }
      if (controller.signal.aborted) {
        r.stop();
        return;
      }
      stopRef.current = r.stop;
      setState("ready");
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
