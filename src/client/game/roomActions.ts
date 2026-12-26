import type { TransferCert, HostRole } from "../../shared/cert";
import type { Locale } from "../../shared/locales";
import type * as api from "../api";
import type { uploadPhoto } from "../photo/upload";
import type { GmAction, GmState } from "./gmMachine";
import type { GmEngine } from "./gmEngine";
import { requestHintsAction } from "./hintRequest";
import type { Me } from "./membership";
import type { PlayerEngine, AdminControlBody } from "./playerEngine";
import type { PlayerView } from "./playerView";
import { isOneOf } from "../../shared/guards";

// 部屋の画面の操作（RoomActions）を、React に頼らずに組み立てる。useRoom はこれを呼ぶだけにして、
// 操作の中身は GM とプレイヤーのエンジン・API・保存を差し替えてテストする（tests/unit/roomActions.test.ts）。

/** 解散のイベントが Relay に届くのを待ってから部屋を閉じる。 */
export const DISSOLVE_LINGER_MS = 5000;
/** GM を渡した後、交代のイベントが届くまで古い GM の接続を残す。 */
export const TRANSFER_LINGER_MS = 5000;
/** 交代先が引き継いだのが見えないときに、GM の接続を残しておく上限。 */
export const TRANSFER_HANDOVER_MAX_MS = 60_000;
/** 部屋を出た後、leave が Relay に届くまでプレイヤーの接続を残す。 */
export const LEAVE_LINGER_MS = 3000;

export interface RoomActions {
  switchRole(role: HostRole): Promise<void>;
  start(): void;
  /** 撮った写真（encodeJpeg 済み）を出す。GM はお題、プレイヤーは提出。失敗は reject する。 */
  shutter(blob: Blob): Promise<void>;
  /** プレイヤー：提出した後に、撮り直しを始めた（true）か、やめた（false）ことを GM に知らせる。 */
  setRedoing(active: boolean): void;
  /** GM：ヒントの生成に失敗した後にやり直す。 */
  retryHints(): Promise<void>;
  /** GM：ヒントができた後、好きなときにプレイヤーのターン（3 分の制限時間）を始める。 */
  beginHunt(): void;
  pickToggle(pid: string): void;
  /** GM：選んだ写真を、1 つ前に選んだ写真と同点にする（もう一度で戻す）。 */
  tieToggle(pid: string): void;
  confirmPicks(): void;
  nextRound(): void;
  backToLobby(): void;
  /** GM：ロビーで GM を渡す。渡した後は新しい pid のプレイヤーとして入り直す。 */
  transfer(pid: string, retainAdmin?: boolean): Promise<void>;
  /** GM：解散のイベントを流してから部屋を閉じ、トップに戻る。 */
  dissolve(): Promise<void>;
  /** プレイヤー：部屋を出てトップに戻る（GM は解散）。 */
  leave(): Promise<void>;
  /** ロビーで自分の名前を変える。参加証を取り直し、GM（自分が GM なら全員）に知らせる。 */
  rename(name: string): Promise<void>;
  /** ロビーで自分の画面の言語を変える（ゲーム中は変えられない）。GM にも知らせる。 */
  setLocale(locale: Locale): void;
}

/** Admin が GM に頼める操作。 */
const ADMIN_COMMANDS = ["start", "nextRound", "backToLobby", "dissolve"] as const;
type AdminCommand = (typeof ADMIN_COMMANDS)[number];
const isAdminCommand = (t: GmAction["type"]): t is AdminCommand => isOneOf(ADMIN_COMMANDS, t);

/**
 * Admin（GM でない管理者）の操作を、GM に頼む admin_control にする。頼めない操作か、まだ GM の状態が
 * 見えていない（つないでいる最中、切れた、解散した）なら null。
 * phase・round・gameId は、GM が古い画面からの頼みを捨てるために付ける。
 */
export function adminControlFor(
  action: GmAction,
  view: Pick<PlayerView, "phase" | "round" | "gameId">,
  epoch: number,
  locale: Locale,
): AdminControlBody | null {
  if (!isAdminCommand(action.type)) return null;
  const { phase } = view;
  if (phase === "connecting" || phase === "dissolved" || phase === "disconnected") return null;
  return {
    type: "admin_control",
    epoch,
    command: action.type,
    phase,
    round: view.round,
    gameId: view.gameId,
    ...(action.type === "start" ? { locale } : {}),
  };
}

/** 画面の上に出す、GM の交代の途中の状態。 */
export function roomStatus(
  pending: Me["pending"],
  claimFailed: boolean,
): "claiming" | "rejoining" | "claimFailed" | null {
  if (claimFailed) return "claimFailed";
  if (pending?.kind === "claim") return "claiming";
  if (pending?.kind === "rejoin") return "rejoining";
  return null;
}

/** 自分の表示名。プレイヤーは、同じ名前の人と区別する GM の付けた表示名（無ければ名前）。 */
export function myLabel(
  me: Pick<Me, "role" | "name" | "pid">,
  players: readonly { pid: string; label: string }[],
): string {
  if (me.role === "gm") return me.name;
  return players.find((p) => p.pid === me.pid)?.label ?? me.name;
}

/** この端末が部屋の状態を持つ（GM として配信する）か。GM 未指定の管理者が自分で配信するときも。 */
export const isHosting = (me: Pick<Me, "role" | "gmPid" | "pid">): boolean =>
  me.role === "gm" || (me.role === "admin" && me.gmPid === me.pid);

/** picking に入って results がまだ無いラウンドの印（写真の確かめを 1 ラウンドに 1 回だけ始める）。 */
export function photoCheckKey(s: GmState | undefined): string | null {
  return s?.phase === "picking" && s.results === null ? `${s.gameId}:${s.round}` : null;
}

/** 画面の言語を変えてよいか（ヒントの言語一覧はゲームを始めたときに決めるので、ゲーム中は変えない）。 */
export const canChangeLocale = (phase: PlayerView["phase"]): boolean =>
  phase === "lobby" || phase === "connecting";

type GmHandle = Pick<
  GmEngine,
  "state" | "dispatch" | "flush" | "close" | "handOver" | "changeRole" | "rename"
>;
type PlayerHandle = Pick<
  PlayerEngine,
  "view" | "epoch" | "send" | "requestControl" | "flush" | "leave" | "rename" | "relocale"
>;

type RoomApi = Pick<
  typeof api,
  "requestHints" | "requestUpload" | "closeRoom" | "switchHostRole" | "transfer" | "rename"
>;

export interface RoomActionDeps {
  code: string;
  /** 画面に出ている自分（トークンと役割はこれを使う）。 */
  me: Me;
  /** 保存した最新の自分（seq や名前は画面の me より新しいことがある）。 */
  latestMe(): Me;
  gm?: GmHandle | undefined;
  player?: PlayerHandle | undefined;
  view: PlayerView;
  uiLocale(): Locale;
  api: RoomApi;
  uploadPhoto: typeof uploadPhoto;
  sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string>;
  /** shutter を送り終えた写真。送り直しでは shutter を再送せず、アップロードと submit だけやり直す。 */
  shuttered: WeakSet<Blob>;
  newGameId(): string;
  now(): number;
  sleep(ms: number): Promise<void>;
  /** 資格を保存して画面の me にも反映する。 */
  updateMe(patch: (cur: Me) => Me): void;
  /** 資格を消してトップに戻る。 */
  exit(): void;
  /** 画面を離れてエンジンを閉じるときに、接続を残す時間。 */
  setLinger(ms: number): void;
  setUiLocale(locale: Locale): void;
  forgetGm(code: string): void;
  saveLastName(name: string): void;
}

export function createRoomActions(d: RoomActionDeps): RoomActions {
  const { code, me, gm, player, view } = d;

  const dispatch = (a: GmAction) => {
    if (gm) return gm.dispatch(a);
    if (me.role !== "admin" || !player) return;
    const body = adminControlFor(a, player.view, player.epoch, d.uiLocale());
    if (body) player.requestControl(body);
  };

  const uploader = (token: string) => ({
    requestUpload: (input: { gameId: string; round: number; size: number }) =>
      d.api.requestUpload(code, token, input),
  });

  const askHints = async (key: string) =>
    dispatch(
      await requestHintsAction(
        () => d.api.requestHints(code, me.roomToken, key, gm?.state.gameLocales),
        d.now,
      ),
    );

  const dissolve = async () => {
    if (me.role === "admin" && !gm) {
      dispatch({ type: "dissolve" });
      await player?.flush();
      await d.sleep(DISSOLVE_LINGER_MS);
      await d.api.closeRoom(code, me.roomToken);
      return d.exit();
    }
    if (!gm) return;
    gm.dispatch({ type: "dissolve" });
    await gm.flush();
    d.setLinger(DISSOLVE_LINGER_MS);
    try {
      await d.api.closeRoom(code, me.roomToken);
    } catch (e) {
      // 部屋の後始末は cron と有効期限でも行われるので、トップには戻す。
      console.error("部屋を閉じられなかった", e);
    }
    d.forgetGm(code);
    d.exit();
  };

  return {
    switchRole: async (role) => {
      if (view.phase !== "lobby" || role === me.role) return;
      if (!gm && me.role === "admin" && role === "gm" && player) {
        player.send({
          type: "admin_control",
          epoch: player.epoch,
          command: "becomeGm",
          phase: "lobby",
          round: view.round,
          gameId: view.gameId,
        });
        await player.flush();
        return;
      }
      if (!gm) return;
      const cur = d.latestMe();
      const credentials = await d.api.switchHostRole(code, cur.roomToken, {
        name: cur.name,
        pubkey: cur.pubkey,
        role,
      });
      gm.changeRole({ ...credentials, role, name: cur.name });
      await gm.flush();
      d.updateMe((m) => ({ ...m, ...credentials, role, gmPid: m.pid }));
    },
    start: () => dispatch({ type: "start", gameId: d.newGameId() }),
    shutter: async (blob) => {
      if (gm) {
        const s = gm.state;
        if (s.phase !== "gmTurn" || !s.gameId) return;
        const key = await d.uploadPhoto(uploader(me.roomToken), blob, {
          gameId: s.gameId,
          round: s.round,
        });
        gm.dispatch({ type: "gmPhotoUploaded", key });
        await askHints(key);
      } else if (player) {
        const { round, gameId } = player.view;
        if (!gameId) return;
        if (!d.shuttered.has(blob)) {
          const hash = await d.sha256Hex(new Uint8Array(await blob.arrayBuffer()));
          player.send({ type: "shutter", round, hash });
          d.shuttered.add(blob);
        }
        const key = await d.uploadPhoto(uploader(me.roomToken), blob, { gameId, round });
        player.send({ type: "submit", round, key });
      }
    },
    setRedoing: (active) => player?.send({ type: "redo", round: player.view.round, active }),
    retryHints: async () => {
      const key = gm?.state.gmPhotoKey;
      if (!gm || gm.state.phase !== "hintError" || !key) return;
      gm.dispatch({ type: "retryHints" });
      await askHints(key);
    },
    beginHunt: () => dispatch({ type: "beginHunt", at: d.now() }),
    pickToggle: (pid) => dispatch({ type: "togglePick", pid }),
    tieToggle: (pid) => dispatch({ type: "toggleTie", pid }),
    confirmPicks: () => dispatch({ type: "confirmPicks" }),
    nextRound: () => dispatch({ type: "nextRound" }),
    backToLobby: () => dispatch({ type: "backToLobby" }),
    transfer: async (pid, retainAdmin = false) => {
      if (!gm || gm.state.phase !== "lobby") return;
      const cert: TransferCert = await d.api.transfer(code, me.roomToken, pid, retainAdmin);
      // 交代証を待つ間にゲームを始めていたら、交代の知らせは流れない。そのまま GM を続ける。
      if (gm.state.phase !== "lobby") return;
      gm.dispatch({ type: "transferred", transfer: cert });
      await gm.flush();
      // 交代のイベントを流したら GM としては何もしない。接続は交代先が引き継いだのが見えるまで残す
      // （交代先が切れていたり再読み込み中でも、戻ってきたら交代のイベントを受け取れるように）。
      // 先に止めるので、この後に状態や epoch が書き戻されることも無い。
      gm.handOver(TRANSFER_LINGER_MS, TRANSFER_HANDOVER_MAX_MS);
      d.forgetGm(code);
      // GM の参加証のままではプレイヤーになれないので、新しい鍵で入り直す（再読み込みしても続ける）。
      d.updateMe((cur) => ({ ...cur, pending: { kind: "rejoin", gmPid: pid, retainAdmin } }));
    },
    dissolve,
    rename: async (name) => {
      const cur = d.latestMe();
      const { roomToken, cert } = await d.api.rename(code, cur.roomToken, {
        name,
        pubkey: cur.pubkey,
      });
      const next = { name: cert.body.name, roomToken, cert };
      d.updateMe((m) => ({ ...m, ...next }));
      d.saveLastName(next.name);
      gm?.rename(next);
      player?.rename(next);
    },
    setLocale: (locale) => {
      if (!canChangeLocale(view.phase)) return;
      d.setUiLocale(locale);
      player?.relocale();
    },
    leave: async () => {
      if (gm) return dissolve();
      if (player) {
        // GM に出たことを知らせ、届くまで少し接続を残す（閉じるのは画面を離れたとき）。
        player.leave();
        d.setLinger(LEAVE_LINGER_MS);
      }
      d.exit();
    },
  };
}
