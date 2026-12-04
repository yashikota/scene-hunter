import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { importPrivateKey, sha256Hex } from "../../shared/crypto";
import { EnvelopeVerifier } from "../../shared/envelope";
import * as api from "../api";
import { createMoqNetConnector, type MoqConnector } from "../moq/session";
import { uploadPhoto } from "../photo/upload";
import { useBrowserLocale } from "../ui/locale";
import type { Locale } from "../../shared/locales";
import { useWakeLock } from "../ui/useWakeLock";
import type { GmAction, GmState } from "./gmMachine";
import { forgetGm, GmEngine } from "./gmEngine";
import { hintsToResume, requestHintsAction } from "./hintRequest";
import { newGameId } from "./ids";
import {
  becomeAdminUntilDone,
  claimUntilDone,
  clearMe,
  loadMe,
  rejoinUntilDone,
  saveLastName,
  saveMe,
  type Me,
} from "./membership";
import { checkRoundPhotos } from "./photoCheck";
import { PlayerEngine } from "./playerEngine";
import { initialView, type PlayerView } from "./playerView";
import {
  createRoomActions,
  isHosting,
  myLabel,
  photoCheckKey,
  roomStatus,
  type RoomActions,
} from "./roomActions";
import type { Role } from "../../shared/cert";

// 部屋の画面が使う 1 つの入り口。役割（GM / プレイヤー）に応じて GmEngine か PlayerEngine を回し、
// 画面には同じ形の表示モデル（PlayerView）と操作（actions）を渡す。
//
// 写真とヒントのうち、ここで受け持つのは「撮った写真（JPEG の Blob）を受け取ってから先」：
// - GM：アップロード → gmPhotoUploaded → ヒントの生成 → hintsReady / hintsFailed（retryHints でやり直し）
//   → GM が「探しに行く」を押す（beginHunt）とプレイヤーのターンが始まる
// - プレイヤー：SHA-256 → shutter を送る → アップロード → submit を送る（出し直しも同じ流れ）
// - GM：picking に入ったら、写真を集めてハッシュを確かめ（photoChecked）、results を送る（resultsReady）
// カメラと JPEG への変換（Task 16）は画面側で足す。

export interface Room {
  role: Role;
  /** label は画面に出す名前（同じ名前の人がいれば「(2)」が付く）、name は自分で付けた名前。 */
  me: { pid: string; label: string; name: string };
  /** GM の名前（参加証の名前）。まだ分からなければ空文字。 */
  gmName: string;
  view: PlayerView;
  /** この端末の画面の言語。部屋の人ごとに違ってよい。ヒントもこの言語で出す（あれば）。 */
  locale: Locale;
  gm?: { state: GmState; dispatch(a: GmAction): void } | undefined;
  /**
   * GM の交代の途中なら、その段階（この間は部屋の画面の代わりに待ちの画面を出す）。
   * claiming：交代先として GM の参加証を取り直している。rejoining：GM を渡し、プレイヤーとして入り直している。
   * claimFailed：取り直せなかった（部屋が無い、交代証の期限切れなど）。
   */
  status: "claiming" | "rejoining" | "claimFailed" | null;
  /** プレイヤー：GM の接続が切れたと判断した時刻（ミリ秒）。つながっている間は null。 */
  gmDisconnectedSince: number | null;
  /** 自分の接続が切れて、3 秒以上つなぎ直せていない（つなぎ直しは自動）。 */
  reconnecting: boolean;
  actions: RoomActions;
}

const serverPub = (): string => import.meta.env.VITE_SERVER_PUBLIC_KEY ?? "";
const nowMs = () => Date.now();
/** 写真の取得が応答なしで止まったときにあきらめるまでの時間。 */
const PHOTO_TIMEOUT_MS = 10_000;

/** start に渡す GameId（tests はここから読む）。 */

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Engine = { kind: "gm"; gm: GmEngine } | { kind: "player"; player: PlayerEngine };

export function useRoom(code: string, connector: MoqConnector = defaultConnector()): Room {
  const navigate = useNavigate();
  const [me, setMe] = useState<Me>(() => {
    const m = loadMe(code);
    if (!m) throw new Error(`no membership for room ${code}`);
    return m;
  });
  // 画面の言語は端末ごと（前に選んだ言語、無ければブラウザの言語）。部屋の言語には合わせない。
  const [uiLocale, setUiLocale] = useBrowserLocale();
  const uiLocaleRef = useRef(uiLocale);
  uiLocaleRef.current = uiLocale;
  const [engine, setEngine] = useState<Engine | null>(null);
  const [claimFailed, setClaimFailed] = useState(false);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  /** 閉じるときに待つ時間（解散の直後だけ）。 */
  const linger = useRef(0);
  /** shutter イベントを送り終えた写真。送り直しでは shutter を再送せず、アップロードと submit だけやり直す。 */
  const shuttered = useRef(new WeakSet<Blob>());
  const requestGmRef = useRef<(pid: string) => void>(() => {});
  const meRef = useRef(me);
  meRef.current = me;

  /** 資格を保存して画面の me にも反映する。seq は保存したものが最新なので、それを引き継ぐ。 */
  const updateMe = useCallback(
    (patch: (cur: Me) => Me) => {
      const next = patch(loadMe(code) ?? meRef.current);
      saveMe(next);
      setMe(next);
    },
    [code],
  );

  const exit = useCallback(() => {
    clearMe(code);
    void navigate({ to: "/" });
  }, [code, navigate]);

  const hosting = isHosting(me);
  const pending = me.pending;
  // 入り直しの最中は MoQ を使わない（GM の接続は交代のときに閉じた）。
  const rejoining = pending?.kind === "rejoin";

  useEffect(() => {
    if (rejoining) {
      setEngine(null);
      return;
    }
    let cancelled = false;
    let made: Engine | null = null;
    const start = async () => {
      const privateKey = await importPrivateKey(me.privateKey);
      if (cancelled) return;
      const verifier = new EnvelopeVerifier(serverPub(), code, () => Math.floor(nowMs() / 1000));
      if (hosting) {
        const gm = new GmEngine(me, {
          connector,
          verifier,
          privateKey,
          now: nowMs,
          uiLocale: () => uiLocaleRef.current,
          onAdminGmRequest: (pid) => requestGmRef.current(pid),
        });
        gm.subscribe(rerender);
        // 交代先として GM になったときは、前の GM の epoch を越える
        gm.start(meRef.current.gmEpochFloor ?? 0);
        made = { kind: "gm", gm };
      } else {
        // 使った seq は保存した方に入っている（state の me は seq を更新しない）
        const player: PlayerEngine = new PlayerEngine(loadMe(code) ?? me, {
          connector,
          verifier,
          privateKey,
          serverPub: serverPub(),
          now: nowMs,
          uiLocale: () => uiLocaleRef.current,
          saveSeq: (seq) => saveMe({ ...(loadMe(code) ?? meRef.current), seq }),
          saveGmPid: (gmPid) => saveMe({ ...(loadMe(code) ?? meRef.current), gmPid }),
          onTransferToMe: (transfer) =>
            updateMe((cur) =>
              cur.pending?.kind === "claim"
                ? cur
                : { ...cur, pending: { kind: "claim", transfer, fromEpoch: player.epoch } },
            ),
        });
        player.subscribe(rerender);
        player.start();
        made = { kind: "player", player };
      }
      setEngine(made);
    };
    // StrictMode の付け外しで epoch を無駄に進めないよう、次の tick で始める。
    const timer = setTimeout(() => {
      start().catch((e: unknown) => {
        // 保存した資格が壊れている（鍵を読み込めないなど）。入り直してもらう。
        console.error("部屋につなげなかった", e);
        if (!cancelled) exit();
      });
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (made?.kind === "gm") made.gm.close(linger.current);
      if (made?.kind === "player") made.player.close(linger.current);
      linger.current = 0;
    };
    // me は pid と privateKey だけを見て張り直す（名前の変更などで接続を作り直さない）
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [code, hosting, me.pid, me.privateKey, rejoining, connector, updateMe, exit]);

  // 交代先に選ばれたら、交代証で GM の参加証を取り直す（再読み込みしても保存した交代証で続ける）。
  useEffect(() => {
    if (pending?.kind !== "claim") return;
    let stopped = false;
    const timer = setTimeout(() => {
      claimUntilDone(loadMe(code) ?? meRef.current, pending, { stopped: () => stopped })
        .then((next) => {
          if (stopped) return;
          if (next) return updateMe(() => ({ ...next, gmEpochFloor: pending.fromEpoch }));
          updateMe((cur) => ({ ...cur, pending: undefined }));
          setClaimFailed(true);
        })
        .catch((e: unknown) => console.error("GM を引き継げなかった", e));
    }, 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [pending, code, updateMe]);

  // GM を渡した後は、新しい鍵でプレイヤーとして入り直す（入れるまで間隔を伸ばしながら）。
  useEffect(() => {
    if (pending?.kind !== "rejoin") return;
    let stopped = false;
    const timer = setTimeout(() => {
      (() => {
        const cur = loadMe(code) ?? meRef.current;
        const opts = { stopped: () => stopped };
        return pending.retainAdmin
          ? becomeAdminUntilDone(cur, { ...opts, latest: () => loadMe(code) ?? meRef.current })
          : rejoinUntilDone(cur, opts);
      })()
        .then((next) => {
          if (stopped) return;
          if (!next) return exit();
          // サーバーの記録はまだ交代先の claim 前のこともあるので、自分が渡した交代先に従う
          updateMe(() => ({ ...next, gmPid: pending.gmPid }));
        })
        .catch((e: unknown) => console.error("プレイヤーとして入り直せなかった", e));
    }, 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [pending, code, updateMe, exit]);

  const gm = engine?.kind === "gm" ? engine.gm : undefined;
  const player = engine?.kind === "player" ? engine.player : undefined;
  const gmState = gm?.state;
  const playerView = player?.view;
  const view = useMemo(
    () => (gm ? gm.view() : (playerView ?? initialView())),
    // gm.view() は gm.state から作るので、gmState が変わったら作り直す
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [gm, gmState, playerView, me.role],
  );

  // GM：ゲームの間は画面を消さない（GM の端末が止まると、撮影の時刻とヒントが狂う）。
  useWakeLock(gmState !== undefined && gmState.phase !== "lobby" && !gmState.dissolved);

  // GM：picking に入ったら（results がまだ無ければ）写真を確かめて results を送る。
  const checkKey = photoCheckKey(gmState);
  useEffect(() => {
    if (!gm || checkKey === null) return;
    let stopped = false;
    const s = gm.state;
    checkRoundPhotos(s, {
      listPhotos: (query) => api.listPhotos(code, meRef.current.roomToken, query),
      fetchBytes: async (url) => {
        const res = await fetch(url, { signal: AbortSignal.timeout(PHOTO_TIMEOUT_MS) });
        if (!res.ok) throw new Error(`photo ${res.status}`);
        return new Uint8Array(await res.arrayBuffer());
      },
      sha256Hex,
      dispatch: (a) => gm.dispatch(a),
      stopped: () => stopped,
      sleep,
    }).catch((e: unknown) => console.error("写真を確かめられなかった", e));
    return () => {
      stopped = true;
    };
  }, [gm, checkKey, code]);

  // GM：再読み込みで hinting のまま戻ったら、ヒントを頼み直す（前の依頼は再読み込みで消えた）。
  const resumed = useRef(new WeakSet<GmEngine>());
  useEffect(() => {
    if (!gm || resumed.current.has(gm)) return;
    resumed.current.add(gm);
    const key = hintsToResume(gm.state);
    if (key === null) return;
    void requestHintsAction(
      () => api.requestHints(code, meRef.current.roomToken, key, gm.state.gameLocales),
      nowMs,
    ).then((a) => gm.dispatch(a));
  }, [gm, code]);

  const actions = useMemo<RoomActions>(
    () =>
      createRoomActions({
        code,
        me,
        latestMe: () => loadMe(code) ?? meRef.current,
        gm,
        player,
        view,
        uiLocale: () => uiLocaleRef.current,
        api,
        uploadPhoto,
        sha256Hex,
        shuttered: shuttered.current,
        newGameId,
        now: nowMs,
        sleep,
        updateMe,
        exit,
        setLinger: (ms) => {
          linger.current = ms;
        },
        setUiLocale: (locale) => {
          uiLocaleRef.current = locale;
          setUiLocale(locale);
        },
        forgetGm,
        saveLastName,
      }),
    [gm, player, code, me, exit, updateMe, view, setUiLocale],
  );

  const label = myLabel(me, view.players);
  const status = roomStatus(pending, claimFailed);
  requestGmRef.current = (pid) => {
    void actions
      .transfer(pid, false)
      .catch((e: unknown) => console.error("管理者への GM 交代に失敗", e));
  };
  return {
    role: me.role,
    me: { pid: me.pid, label, name: me.name },
    gmName: gm ? me.name : (player?.gmName() ?? ""),
    view,
    locale: uiLocale,
    gm: gm && { state: gm.state, dispatch: (a) => gm.dispatch(a) },
    status,
    gmDisconnectedSince: player?.gmDisconnectedSince ?? null,
    reconnecting: (gm ?? player)?.reconnecting ?? false,
    actions,
  };
}

let sharedConnector: MoqConnector | undefined;
function defaultConnector(): MoqConnector {
  sharedConnector ??= createMoqNetConnector();
  return sharedConnector;
}
