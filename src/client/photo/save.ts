import type { AlbumPhoto } from "./album";

// アルバムの写真を集めて、端末に保存する。スマホでは共有シート（写真アプリに入れられる）、ほかは ZIP のダウンロード。

const FETCH_CONCURRENCY = 4;
const FETCH_TRIES = 2;
const FETCH_TIMEOUT_MS = 20_000;
/** ダウンロードが始まるまで object URL を残しておく時間。 */
const REVOKE_AFTER_MS = 60_000;

async function fetchPhoto(p: AlbumPhoto, signal: AbortSignal): Promise<File | null> {
  for (let i = 0; i < FETCH_TRIES && !signal.aborted; i++) {
    try {
      const res = await fetch(p.url, {
        // 画面の <img> が CORS 無しで読んだ応答がキャッシュにあると、それが使われて CORS で失敗することがある
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
      });
      if (!res.ok) throw new Error(`photo ${res.status}`);
      return new File([await res.arrayBuffer()], p.fileName, { type: "image/jpeg" });
    } catch (e) {
      if (!signal.aborted) console.warn("保存する写真を取得できなかった", e);
    }
  }
  return null;
}

/** 写真を数枚ずつ取り、渡した順のファイルにして返す。取れなかったものは抜く。 */
export async function fetchPhotos(
  photos: readonly AlbumPhoto[],
  signal: AbortSignal,
  onProgress: (done: number) => void,
): Promise<File[]> {
  const files: (File | null)[] = photos.map(() => null);
  const queue = [...photos.entries()];
  let done = 0;
  const worker = async (): Promise<void> => {
    for (let next = queue.shift(); next && !signal.aborted; next = queue.shift()) {
      const [i, photo] = next;
      files[i] = await fetchPhoto(photo, signal);
      if (!signal.aborted) onProgress(++done);
    }
  };
  await Promise.all(Array.from({ length: FETCH_CONCURRENCY }, worker));
  return files.filter((f) => f !== null);
}

/** 共有シートを勧める端末か（指で操作し、ファイルを共有できる）。PC では ZIP のほうが扱いやすい。 */
export function canShareFiles(files: File[]): boolean {
  try {
    return matchMedia("(pointer: coarse)").matches && navigator.canShare({ files });
  } catch {
    return false;
  }
}

/**
 * 共有シートを開く。使う人が閉じただけなら true。ブラウザが断ったら false
 * （Chrome は 1 回に共有できる枚数と大きさに上限があり、canShare では分からない）。
 */
export async function sharePhotos(files: File[]): Promise<boolean> {
  try {
    await navigator.share({ files });
    return true;
  } catch (e) {
    return e instanceof DOMException && e.name === "AbortError";
  }
}

/** 写真を 1 つの ZIP にしてダウンロードする。 */
export async function downloadZip(files: File[], zipName: string): Promise<void> {
  const zip = await import("client-zip");
  const blob = await zip.downloadZip(files).blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = zipName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}
