// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { captureFrame, startCamera } from "../../src/client/photo/camera";

type VideoSink = Parameters<typeof startCamera>[0];

function fakeVideo(): VideoSink {
  return { srcObject: null, play: vi.fn(() => Promise.resolve()) };
}

function stubUserMedia(impl: () => Promise<unknown>) {
  const getUserMedia = vi.fn((_c?: MediaStreamConstraints) => impl());
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  return getUserMedia;
}

const domError = (name: string) => Object.assign(new Error(name), { name });

describe("startCamera", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["NotAllowedError", "denied"],
    ["SecurityError", "denied"],
    ["NotFoundError", "unavailable"],
    ["OverconstrainedError", "unavailable"],
    ["NotReadableError", "unavailable"],
  ])("%s は %s", async (name, expected) => {
    stubUserMedia(() => Promise.reject(domError(name)));
    expect(await startCamera(fakeVideo())).toEqual({
      error: expected,
    });
  });

  it("背面カメラを優先して映し、stop で止める", async () => {
    const track = { stop: vi.fn() };
    const stream = { getTracks: () => [track] };
    const getUserMedia = stubUserMedia(() => Promise.resolve(stream));
    const video = fakeVideo();
    const r = await startCamera(video);
    expect(getUserMedia.mock.calls[0]![0]?.video).toEqual({ facingMode: { ideal: "environment" } });
    expect(video.srcObject).toBe(stream);
    if ("error" in r) throw new Error("unexpected error");
    r.stop();
    expect(track.stop).toHaveBeenCalled();
    expect(video.srcObject).toBeNull();
  });

  it("取りやめた起動は、取れたトラックを止めて video に触らない", async () => {
    const track = { stop: vi.fn() };
    const stream = { getTracks: () => [track] };
    const controller = new AbortController();
    stubUserMedia(async () => {
      controller.abort();
      return stream;
    });
    const other = new MediaStream();
    const play = vi.fn(() => Promise.resolve());
    const video: VideoSink = { srcObject: other, play };
    const r = await startCamera(video, controller.signal);
    expect(r).toEqual({ error: "unavailable" });
    expect(track.stop).toHaveBeenCalled();
    expect(video.srcObject).toBe(other);
    expect(play).not.toHaveBeenCalled();
  });
});

describe("captureFrame", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("長辺 1280 に収めた canvas に写す", () => {
    const drawImage = vi.fn();
    const getContext = vi.fn(() => ({ drawImage }));
    const canvas = { width: 0, height: 0, getContext };
    const video = document.createElement("video");
    Object.defineProperties(video, { videoWidth: { value: 4000 }, videoHeight: { value: 3000 } });
    vi.stubGlobal("document", { createElement: () => canvas });
    const r = captureFrame(video);
    // JPEG にするため読み戻すので、CPU に置く canvas にする
    expect(getContext).toHaveBeenCalledWith("2d", { willReadFrequently: true });
    expect([r.w, r.h]).toEqual([1280, 960]);
    expect([canvas.width, canvas.height]).toEqual([1280, 960]);
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 1280, 960);
  });
});
