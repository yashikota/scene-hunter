import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import type { AlbumPageRef } from "../../shared/album";
import { m } from "../paraglide/messages";
import type { RoomPhotos } from "../photo/useRoomPhotos";
import { Button } from "../ui/Button";
import { copyText, useCopied } from "../ui/copy";
import { formatDate } from "../ui/format";

const pageLink = (id: string) => `${location.origin}/a/${id}`;

/** GM：写真のページを公開して、リンクを配る。誰が何を見られるかを、公開する前に伝える。 */
export function PublishPhotos({
  page,
  publishing,
}: {
  page: AlbumPageRef | undefined;
  publishing: NonNullable<RoomPhotos["publishing"]>;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setFailed(false);
    try {
      await f();
    } catch (e) {
      console.error("写真のページを変えられなかった", e);
      setFailed(true);
    }
    setBusy(false);
  };
  return (
    <section
      style={{ display: "flex", flexDirection: "column", gap: 10, borderTop: "var(--border)" }}
    >
      <h2 className="sh-display" style={{ fontSize: 17, margin: "14px 0 0" }}>
        {m.album_publish_title()}
      </h2>
      {page ? (
        <Published page={page} busy={busy} onRemove={() => void run(publishing.unpublish)} />
      ) : (
        <>
          <p className="sh-sub" style={{ margin: 0, fontSize: 14 }}>
            {m.album_publish_note()}
          </p>
          <Button disabled={busy} onClick={() => void run(publishing.publish)}>
            {busy ? m.album_publishing() : m.album_publish_button()}
          </Button>
        </>
      )}
      {failed && (
        <p role="alert" className="sh-error">
          {m.error_failed()}
        </p>
      )}
    </section>
  );
}

function Published({
  page,
  busy,
  onRemove,
}: {
  page: AlbumPageRef;
  busy: boolean;
  onRemove(): void;
}) {
  const [copied, flashCopied] = useCopied();
  const link = pageLink(page.id);
  return (
    <>
      <a href={link} target="_blank" rel="noreferrer" style={{ alignSelf: "center" }}>
        <QRCodeSVG
          value={link}
          size={160}
          marginSize={4}
          title={m.album_open()}
          style={{ display: "block" }}
        />
      </a>
      <input
        readOnly
        className="sh-input"
        aria-label={m.album_publish_title()}
        value={link}
        onFocus={(e) => e.currentTarget.select()}
        style={{ fontSize: 13 }}
      />
      <p className="sh-sub" style={{ margin: 0, fontSize: 13 }}>
        {m.album_expires({ date: formatDate(page.expiresAt) })}
      </p>
      <div className="sh-row sh-row--even">
        <Button variant="quiet" disabled={busy} onClick={onRemove}>
          {m.album_unpublish()}
        </Button>
        <Button
          variant="quiet"
          onClick={() => void copyText(link).then((ok) => ok && flashCopied())}
        >
          <span aria-live="polite">{copied ? m.link_copied() : m.copy_link()}</span>
        </Button>
      </div>
    </>
  );
}
