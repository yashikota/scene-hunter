import { m } from "../paraglide/messages";

/** 全員が提出した後の、締め切りまでの秒数。締め切りが決まっていなければ何も出さない。 */
export function ClosingNote({ seconds }: { seconds: number | null }) {
  return (
    <>
      {seconds !== null && (
        <p className="sh-closing" aria-hidden="true">
          {m.closing_in({ count: seconds })}
        </p>
      )}
      {/* 秒が減るたびには読み上げず、締め切りが決まったときに 1 度だけ知らせる */}
      <span className="sh-sr-only" role="status">
        {seconds === null ? "" : m.closing_soon()}
      </span>
    </>
  );
}
