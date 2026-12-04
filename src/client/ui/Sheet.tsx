import { AnimatePresence } from "motion/react";
import * as mo from "motion/react-m";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { m } from "../paraglide/messages";
import { Button } from "./Button";
import { Icon, ICON } from "./Icon";
import { SMOOTH, SPRING } from "./motion";

/**
 * 画面の下から出す確かめや選択のシート。外側を押すと閉じる（busy のあいだは閉じない）。
 * ブラウザの confirm() は見た目が画面と揃わないので、こちらを使う。
 * open を false にすると、下へ引っ込めてから消す。
 * center は画面の真ん中に出す（解散の確かめや遊び方のように、操作を止めて見てほしいもの）。
 * closable なら、右上に閉じる（×）ボタンを置く。
 *
 * 中身はネイティブの <dialog> を showModal() で開く（Modern Web Guidance の dialog）。
 * 後ろの画面の inert、Tab の閉じ込め、top layer、Esc と Android の戻るでの閉じ、閉じたあとのフォーカスの戻りはブラウザに任せる。
 */
export function Sheet({
  open,
  ...rest
}: {
  open: boolean;
  center?: boolean;
  closable?: boolean;
  title: string;
  busy?: boolean;
  onCancel(): void;
  children: ReactNode;
}) {
  // body の直下に出す
  return createPortal(
    <AnimatePresence>{open && <SheetDialog key="sheet" {...rest} />}</AnimatePresence>,
    document.body,
  );
}

function SheetDialog({
  center = false,
  closable = false,
  title,
  busy = false,
  onCancel,
  children,
}: {
  center?: boolean;
  closable?: boolean;
  title: string;
  busy?: boolean;
  onCancel(): void;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const ready = useModal(dialog, card);
  const cancel = () => !busy && onCancel();
  const hidden = center ? { scale: 0.7, opacity: 0 } : { y: "110%" };
  const shown = center ? { scale: 1, opacity: 1 } : { y: 0 };
  return (
    <mo.dialog
      ref={dialog}
      aria-labelledby={titleId}
      className={`sh-sheet-backdrop ${center ? "sh-sheet-backdrop--center" : ""}`}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.18 } }}
      // Esc や戻るの操作では、ここで止めてから閉じる。閉じる（引っ込める）のは open を false にした親に任せる
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
      // ダイアログは画面いっぱいに広げている。カードの外（ダイアログ自身）を押したら閉じる
      onClick={(e) => e.target === e.currentTarget && cancel()}
    >
      {ready && (
        <mo.div
          ref={card}
          tabIndex={-1}
          className="sh-card sh-card--raised sh-sheet"
          initial={hidden}
          animate={shown}
          exit={hidden}
          transition={center ? SPRING : SMOOTH}
        >
          <div className="sh-sheet-head">
            <h1 id={titleId} className="sh-display" style={{ fontSize: 17 }}>
              {title}
            </h1>
            {closable && (
              <button
                type="button"
                className="sh-icon-btn"
                aria-label={m.close()}
                disabled={busy}
                onClick={onCancel}
              >
                <Icon d={ICON.cross} />
              </button>
            )}
          </div>
          {children}
        </mo.div>
      )}
    </mo.dialog>
  );
}

/**
 * 描かれたらすぐ showModal() で開き、消えるときに close() する。
 * 中身は開いてから描く（開く前の <dialog> は display: none なので、中の autoFocus が効かない）。
 * autoFocus の部品が無ければ、カード自身へフォーカスを移す。
 * Esc を続けて押すなどで、こちらが閉じる前にブラウザが閉じてしまったら、開き直す（open を決めるのは親）。
 */
function useModal(
  dialog: RefObject<HTMLDialogElement | null>,
  card: RefObject<HTMLElement | null>,
): boolean {
  const [ready, setReady] = useState(false);
  const focusAfterOpen = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const box = dialog.current;
    if (!box) return;
    const opener = document.activeElement;
    let unmounting = false;
    const reopen = () => !unmounting && box.isConnected && !box.open && box.showModal();
    box.addEventListener("close", reopen);
    box.showModal();
    focusAfterOpen.current = document.activeElement;
    setReady(true);
    return () => {
      unmounting = true;
      box.removeEventListener("close", reopen);
      box.close();
      // close() はふつう開く前の部品へフォーカスを戻す。戻らなかったとき（中で部品が消えたなど）だけ自分で戻す
      if (opener instanceof HTMLElement && opener.isConnected && !box.contains(opener)) {
        if (document.activeElement === document.body || box.contains(document.activeElement)) {
          opener.focus();
        }
      }
    };
  }, [dialog]);
  useEffect(() => {
    if (!ready) return;
    // 中の autoFocus がフォーカスを動かしていなければ、カードへ移す
    if (document.activeElement === focusAfterOpen.current) card.current?.focus();
  }, [ready, card]);
  return ready;
}

/** 中央に出す「本当に？」の確かめ。やめる（最初のフォーカス）と、する（オレンジ）を並べる。 */
export function ConfirmSheet({
  open,
  title,
  confirmLabel,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  confirmLabel: string;
  onConfirm(): void;
  onCancel(): void;
}) {
  return (
    <Sheet open={open} center title={title} onCancel={onCancel}>
      <div className="sh-row sh-row--even">
        <Button variant="quiet" onClick={onCancel} autoFocus>
          {m.cancel()}
        </Button>
        <Button variant="primary" onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Sheet>
  );
}
