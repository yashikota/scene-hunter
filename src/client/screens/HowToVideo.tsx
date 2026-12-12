import * as mo from "motion/react-m";
import { useState } from "react";
import { m } from "../paraglide/messages";

/** 日本語の遊び方の動画（YouTube）。youtube-nocookie で、再生するまでクッキーを置かせない。 */
const VIDEO_URL = "https://www.youtube-nocookie.com/embed/GTsIUNsPerc?autoplay=1";
/** 押すまで出しておくサムネイル（video/src/Pv.tsx の pv-thumb を縮めたもの）。 */
const THUMB = "/lp/howto-video-ja.webp";
/**
 * YouTube のプレイヤーに要る最小の権限。別オリジンの iframe なので allow-scripts と allow-same-origin を
 * 両方渡しても、このページの側には入れない（lint の react/iframe-missing-sandbox はこのファイルだけ外す）。
 * allow-popups は「YouTube で見る」のため。
 */
const SANDBOX = "allow-scripts allow-same-origin allow-presentation allow-popups";

/**
 * LP の遊び方（日本語）：部屋で遊ぶ様子とスマホの画面を合わせた紹介動画をページの中で再生する。
 * はじめはサムネイルだけを出し、押したときに iframe を読み込む（見ない人には YouTube へ何も送らない）。
 * ページは Referrer-Policy: same-origin なので、YouTube が埋め込みに求める Referer（オリジンだけ）を
 * この iframe にだけ送る。CSP の frame-src は void.config.ts でこのオリジンだけ許す。
 */
export function HowToVideo() {
  const [playing, setPlaying] = useState(false);
  const title = m.lp_howto_video_title();
  return (
    <mo.div
      className="lp-howto-video"
      initial={{ opacity: 0, y: 36 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-60px" }}
      transition={{ type: "spring", stiffness: 160, damping: 20 }}
    >
      {playing ? (
        <iframe
          src={VIDEO_URL}
          title={title}
          sandbox={SANDBOX}
          referrerPolicy="strict-origin-when-cross-origin"
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
        />
      ) : (
        <button
          type="button"
          className="lp-howto-video-play"
          aria-label={title}
          onClick={() => setPlaying(true)}
        >
          <img src={THUMB} alt="" width={1280} height={720} loading="lazy" decoding="async" />
        </button>
      )}
    </mo.div>
  );
}
