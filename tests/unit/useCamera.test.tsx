// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vite-plus/test";

const camera = vi.hoisted(() => ({ startCamera: vi.fn() }));
vi.mock("../../src/client/photo/camera", () => ({ ...camera, captureFrame: vi.fn() }));

import { useCamera } from "../../src/client/photo/useCamera";

afterEach(cleanup);

it("retry の直後の描画から、起動し終えるまで ready に見せない", async () => {
  const stop = vi.fn();
  camera.startCamera.mockResolvedValueOnce({ stop });
  const rendered: string[] = [];
  let retry = () => {};
  function Probe() {
    const cam = useCamera();
    rendered.push(cam.state);
    retry = cam.retry;
    return <video ref={cam.videoRef} muted />;
  }
  await act(async () => void render(<Probe />));
  expect(rendered.at(-1)).toBe("ready");

  let finish = () => {};
  camera.startCamera.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = () => resolve({ stop });
    }),
  );
  rendered.length = 0;
  await act(async () => retry());
  // 途中の描画も含めて確かめる（1 回でも ready で描くと、その間はシャッターが押せてしまう）
  expect(new Set(rendered)).toEqual(new Set(["starting"]));

  await act(async () => finish());
  expect(rendered.at(-1)).toBe("ready");
});
