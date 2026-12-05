import { m } from "../paraglide/messages";
import { Card } from "../ui/Card";

/**
 * 高さを決めた写真の枠。幅いっぱいに写真を切り抜いて収め、dim で薄くする（無効な写真）。写真が無ければ空の枠。
 * alt を省くと飾りの扱い（すぐ横に撮った人の名前を書く一覧で、名前を 2 度読ませない）。
 * 一覧の写真は、見える位置に近づくまで読み込まない（lazy）。100 人の部屋では一覧が 100 枚になり、
 * 全員が全部を一度に読むと会場の回線が詰まるため。画面の上に大きく出すお題の写真だけは eager にする。
 */
export function Thumb({
  url,
  alt = "",
  height,
  dim = false,
  eager = false,
}: {
  url?: string | undefined;
  alt?: string;
  height: number;
  dim?: boolean;
  eager?: boolean;
}) {
  return (
    <div
      style={{
        height,
        width: "100%",
        background: "var(--color-bg)",
        border: "var(--border)",
        borderRadius: "var(--radius-sm)",
        overflow: "hidden",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        opacity: dim ? 0.4 : 1,
      }}
    >
      {url && (
        <img
          src={url}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      )}
    </div>
  );
}

/** お題の写真。幅いっぱいに大きく出し、左上に「お題」の印を重ねる（見比べやすいように）。 */
export function TopicCard({ url }: { url?: string | undefined }) {
  return (
    <Card raised style={{ position: "relative", padding: 8 }}>
      <Thumb url={url} alt={m.topic_photo()} height={180} eager />
      <span className="sh-badge" style={{ position: "absolute", top: 16, left: 16 }}>
        {m.topic_label()}
      </span>
    </Card>
  );
}

/** 写真が来るまでの待ちの表示。 */
export function Collecting({ text }: { text: string }) {
  return (
    <div
      role="status"
      className="sh-sub"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        justifyContent: "center",
        fontSize: 14,
        fontWeight: 800,
      }}
    >
      <span
        className="sh-pulse"
        aria-hidden="true"
        style={{
          width: 14,
          height: 14,
          borderRadius: "50%",
          background: "var(--color-timer)",
          border: "var(--border)",
        }}
      />
      {text}
    </div>
  );
}
