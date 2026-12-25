import { useEffect, useState } from "react";
import { m } from "../paraglide/messages";
import { albumPhotos, type Album } from "../photo/album";
import type { RoomPhotos } from "../photo/useRoomPhotos";
import { canShareFiles, downloadZip, fetchPhotos, sharePhotos } from "../photo/save";
import { Button } from "../ui/Button";
import { Sheet } from "../ui/Sheet";
import { PublishPhotos } from "./PublishPhotos";
import { Collecting } from "./ResultsParts";

/** 直前のゲームの写真を端末に保存するボタン。保存できる写真が無ければ何も出さない。 */
export function SavePhotosButton({
  photos,
  name,
  onPage = false,
}: {
  photos: RoomPhotos | null;
  /** ZIP のファイル名に入れる、部屋の番号など。 */
  name: string;
  /** 公開されたページの中か。部屋の解散の注意を出さない。 */
  onPage?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!photos || albumPhotos(photos.album).photos.length === 0) return null;
  const { album, publishing } = photos;
  const title = publishing ? m.save_photos_button_gm() : m.save_photos_button();
  return (
    <>
      <Button onClick={() => setOpen(true)} aria-haspopup="dialog">
        {title}
      </Button>
      <Sheet open={open} closable title={title} onCancel={() => setOpen(false)}>
        <SavePhotos album={album} name={name} />
        {!onPage && (
          <p className="sh-sub" style={{ margin: 0, fontSize: 13 }}>
            {m.save_photos_note()}
          </p>
        )}
        {publishing && <PublishPhotos page={album.page} publishing={publishing} />}
      </Sheet>
    </>
  );
}

/**
 * 写真を先に集め、集め終わってから保存のボタンを出す。
 * 共有シートはボタンを押した直後にしか開けず、押してから集めると間に合わないため。
 */
function SavePhotos({ album, name }: { album: Album; name: string }) {
  // 開いているあいだに一覧が変わっても（次のゲームが始まるなど）、開いたときの写真を保存する
  const [{ photos, trimmed }] = useState(() => albumPhotos(album));
  const [attempt, setAttempt] = useState(0);
  const [done, setDone] = useState(0);
  const [files, setFiles] = useState<File[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setDone(0);
    setFiles(null);
    void fetchPhotos(photos, controller.signal, setDone).then((got) => {
      if (!controller.signal.aborted) setFiles(got);
    });
    return () => controller.abort();
  }, [photos, attempt]);

  if (files === null) {
    return <Collecting text={m.save_photos_loading({ done, total: photos.length })} />;
  }
  const missing = photos.length - files.length;
  const zip = async () => {
    setFailed(false);
    try {
      await downloadZip(files, `scene-hunter-${name}.zip`);
    } catch (e) {
      console.error("写真を保存できなかった", e);
      setFailed(true);
    }
  };
  const share = async () => {
    // 共有を断られたら（枚数が多いなど）ZIP で渡す
    if (!(await sharePhotos(files))) await zip();
  };
  const sharable = canShareFiles(files);
  return (
    <>
      {files.length > 0 && (
        <p className="sh-sub" role="status" style={{ margin: 0, fontSize: 14 }}>
          {trimmed
            ? m.save_photos_trimmed({ count: files.length })
            : m.save_photos_ready({ count: files.length })}
        </p>
      )}
      {missing > 0 && (
        <>
          <p role="alert" className="sh-error">
            {m.save_photos_missing({ count: missing })}
          </p>
          <Button variant="quiet" onClick={() => setAttempt((n) => n + 1)}>
            {m.hint_retry()}
          </Button>
        </>
      )}
      {failed && (
        <p role="alert" className="sh-error">
          {m.error_failed()}
        </p>
      )}
      {files.length > 0 && (
        <>
          {sharable && (
            <Button variant="primary" onClick={() => void share()}>
              {m.save_photos_share()}
            </Button>
          )}
          <Button variant={sharable ? "secondary" : "primary"} onClick={() => void zip()}>
            {m.save_photos_zip()}
          </Button>
        </>
      )}
    </>
  );
}
