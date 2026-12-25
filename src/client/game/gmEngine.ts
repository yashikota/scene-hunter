import type { EnvelopeVerifier } from "../../shared/envelope";
import { seal } from "../../shared/envelope";
import type { GmEventBody, GmSnapshot, PlayerEvent } from "../../shared/protocol";
import { uniqueLocales, type Locale } from "../../shared/locales";
import { GmInbox } from "../moq/gmInbox";
import { EVENTS_TRACK, GM_PREFIX, gmPath, PLAYER_PREFIX, STATE_TRACK } from "../moq/paths";
import { MoqSession, type FrameWriter, type MoqConnector } from "../moq/session";
import {
  gmReduce,
  hasLeft,
  initialGmState,
  snapshotOf,
  type GmAction,
  type GmState,
} from "./gmMachine";
import { newGameId } from "./ids";
import { loadGm, loadLink, saveGm, saveLink, type KeyValueStorage, type Link } from "./gmPersist";
import { LinkWatch } from "./linkWatch";
import type { Me } from "./membership";
import { applySnapshot, initialView, type PlayerView } from "./playerView";
import { encodeFrame, keepStarting } from "./wire";

// GM のブラウザでゲームを回す：gmReduce に入れたアクションのイベントを封筒に入れて gm/{epoch} の events に書き、
// 状態が変わったら（SNAPSHOT_MIN_MS に 1 回まで）state にスナップショットを書き、localStorage に保存する。
// プレイヤーの p/{pid} は announce で見つけて GmInbox で受ける。

const TICK_MS = 250;
/** 定期のスナップショットを見直す間隔。前に書いた後に状態が変わっていれば書く。 */
const SNAPSHOT_EVERY_MS = 5000;
/**
 * 状態が変わらなくても、この間隔ではスナップショットを書き直す。スナップショットは全員の一覧や写真の URL を持ち、
 * 100 人の部屋では 100 KB 近くになるので、変わらないものを 5 秒ごとに全員へ配り直さない
 * （後から購読した人には、Relay が最新のスナップショットを渡す）。
 */
export const SNAPSHOT_IDLE_MS = 30_000;
/**
 * 状態が変わったときのスナップショットは、この間隔に 1 回までにまとめる（最初の変化はすぐ書き、続く変化は間隔の終わりに
 * まとめて 1 回）。大勢が続けて入る・出すと、変化のたびに全員の一覧を全員へ配ることになり、届くバイト数が人数の 2 乗で増えるため。
 */
export const SNAPSHOT_MIN_MS = 1000;
/**
 * lobby（一覧の全体）、submitted（出した人の全体）、closing（締め切りと撮り直し中の人）は、後のものが前のものを丸ごと置き換えるので、この間隔に 1 回までにまとめる
 * （最初はすぐ書き、続くものは間隔の終わりに最新の 1 つだけを書く）。ほかのイベントを書く前には、待たせているものを先に書く。
 */
export const COALESCE_MS = 500;
const COALESCED = new Set<GmEventBody["type"]>(["lobby", "submitted", "closing"]);
/** resync の要求に応えてスナップショットを書く最短の間隔。 */
const RESYNC_MIN_MS = 1000;
/** この時間、何のメッセージも届かなかったプレイヤーを away にする（プレイヤーは PING_EVERY_MS ごとに ping を送る）。 */
export const PRESENCE_TIMEOUT_MS = 20_000;
/** away の判定を見直す間隔。 */
const PRESENCE_CHECK_MS = 1000;
/**
 * 前の判定からこれより長く空き、その間にプレイヤーのメッセージも処理していなかったら、GM のタブが止まっていた
 * （画面のロックなど）とみなし、全員の最後の時刻を今にし直す。間にメッセージを処理していれば、タブは動いていて
 * タイマーだけが間引かれていた（隠れたタブ）ので、そのまま判定する。
 */
const PRESENCE_SUSPEND_GAP_MS = 5000;
/**
 * away のメッセージは、その人の away を前に切り替えてからこの間隔の間は受け付けない
 * （away と ping を交互に送って、GM にスナップショットやロビーのイベントを書かせ続けることができないように）。
 * 戻す方はすぐに受け付ける（再読み込みの直後の join などで待たせない）。切り替えは 1 人につき 2 秒に 1 往復まで。
 */
export const PRESENCE_FLIP_MIN_MS = 2000;
/**
 * gm/{epoch} の接続が切れたら、epoch を 1 つ上げた新しいセッションでつなぎ直す（同じパスの publish し直しは
 * PoC で 5 回中 3 回しか届かなかったため、再読み込みと同じく epoch を上げる）。
 * 切れたセッションが RECONNECT_STABLE_MS 以上続いていればすぐ、そうでなければ RECONNECT_MIN_MS から倍々
 * （上限 RECONNECT_MAX_MS）待ってからつなぐ（つないではすぐ切れる回線で epoch を上げ続けないように）。
 */
const RECONNECT_STABLE_MS = 30_000;
const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 8000;
/**
 * gm/{epoch} の events は、lobby と gm_turn の直前（それより前の経過はスナップショットが持つ）と、
 * このフレーム数かこの時間を超えたときに新しいグループに切り替える。新しく購読した人（後から入った人、
 * 再読み込み、張り直し）には最新のグループがまるごと届き、1 フレームずつ署名を確かめるので、ロビーで away を
 * 切り替え続ける人がいても、届き直すフレームがこの数を超えないようにする。
 * 区切りの直前のフレームが新しいグループに追い越されても、受け手（followGm）は古いグループを
 * GM_EVENTS_MAX_AGE_MS まで読み切るので取りこぼさない。
 */
export const GM_GROUP_MAX_FRAMES = 32;
const GM_GROUP_MAX_MS = 60_000;

/** この部屋の GM としての保存（状態と epoch）を消す。解散や GM の交代の後に使う。 */
export { forgetGm } from "./gmPersist";

export interface GmEngineDeps {
  onAdminGmRequest?(pid: string): void;
  connector: MoqConnector;
  verifier: EnvelopeVerifier;
  privateKey: CryptoKey;
  /** ミリ秒。 */
  now: () => number;
  /** GM の画面の言語。ゲームを始めるときにヒントの言語一覧の先頭にする。無ければ部屋の言語。 */
  uiLocale?: () => Locale;
  /** 状態と epoch の保存先。省略時は localStorage。 */
  storage?: KeyValueStorage;
  /** Admin の start で使う GameId。省略時は newGameId。 */
  newGameId?: () => string;
}

export class GmEngine {
  state: GmState;
  /** start で決まる。 */
  epoch = 0;
  #me: Me;
  readonly #deps: GmEngineDeps;
  readonly #link: Link;
  readonly #listeners = new Set<() => void>();
  /** currentView が返す表示モデル。知らせるたびに捨てる。 */
  #shownView: PlayerView | null = null;
  readonly #timers: ReturnType<typeof setInterval>[] = [];
  #session?: MoqSession;
  #inbox?: GmInbox;
  #events?: FrameWriter;
  #stateTrack?: FrameWriter;
  /** 封筒の署名は非同期なので、書く順番を保つために 1 本の鎖でつなぐ。 */
  #queue: Promise<void> = Promise.resolve();
  #lastResyncAt = -Infinity;
  /** プレイヤーごとの、最後に検証済みのメッセージを受けた時刻（GM の時計）。保存はしない。 */
  readonly #lastSeen = new Map<string, number>();
  /** プレイヤーごとの、最後に away を切り替えた時刻。 */
  readonly #lastFlip = new Map<string, number>();
  #lastCheckAt?: number;
  /** 前の判定の後に、初めてプレイヤーのメッセージを処理した時刻。タブが止まっていたかの見分けに使う。 */
  #firstInboundAt: number | undefined;
  #unlisten?: () => void;
  #stopped = false;
  #closed = false;
  #handOverTimers: ReturnType<typeof setTimeout>[] = [];
  /** GM を渡した後、交代先の gm/{epoch} の announce を待つ受け取り口。 */
  #onGmAnnounce?: ((path: string, active: boolean) => void) | undefined;
  /** 最後に流した交代や解散の知らせ。閉じるまでにつなぎ直したら流し直す。 */
  #lastWord?: GmEventBody;
  /** gm/{epoch} のセッションが切れていないか。 */
  readonly #linkWatch: LinkWatch;
  #sessionOpenedAt = 0;
  #reconnectDelay = 0;
  #reconnectTimer?: ReturnType<typeof setTimeout>;
  /** いまの events のグループに書いたフレームの数と、グループを始めた時刻。 */
  #groupFrames = 0;
  #groupStartedAt = 0;
  /** 最後にスナップショットを書いた時刻と、そのときの状態。 */
  #snapshotAt = -Infinity;
  #snapshotState: GmState | undefined;
  #snapshotTimer: ReturnType<typeof setTimeout> | undefined;
  /** まとめて書くために待たせているイベント（COALESCED の種類のもの）と、種類ごとの最後に書いた時刻。 */
  #pendingEvent: GmEventBody | undefined;
  #pendingTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #coalescedAt = new Map<string, number>();

  constructor(me: Me, deps: GmEngineDeps) {
    this.#me = me;
    this.#deps = deps;
    this.#link = loadLink(me.code, deps.storage);
    const saved = loadGm(me.code, deps.storage);
    this.state =
      saved && saved.room === me.code && saved.gmPid === me.pid
        ? saved
        : initialGmState({
            room: me.code,
            gmPid: me.pid,
            locale: me.locale,
            rounds: me.rounds,
            limitSec: me.limitSec,
          });
    this.#linkWatch = new LinkWatch(deps.now, () => this.#notify());
  }

  /** gm/{epoch} の接続が切れて、RECONNECT_NOTICE_MS 以上つなぎ直せていない。 */
  get reconnecting(): boolean {
    return this.#linkWatch.reconnecting;
  }

  /**
   * 前の epoch より 1 つ大きい gm/{epoch} で publish を始める。
   * minEpoch は、GM を引き継いだ人が前の GM の epoch を越えるために渡す。
   */
  start(minEpoch = 0): void {
    if (this.#closed || this.#session) return;
    this.#inbox = new GmInbox(this.#me.moqUrl, this.#deps.connector, this.#deps.verifier);
    // 再開した直後は、全員がたった今まで居たものとして数え始める。
    const now = this.#deps.now();
    for (const pid of Object.keys(this.state.players)) {
      // 出た人のメッセージはもう受け付けないので、購読もしない（購読し直しを繰り返して予算を使わないように）。
      if (hasLeft(this.state, pid)) continue;
      this.#lastSeen.set(pid, now);
      this.#listen(pid);
    }
    this.#open(minEpoch, 0);
    this.#timers.push(
      setInterval(() => this.dispatch({ type: "tick", now: this.#deps.now() }), TICK_MS),
      setInterval(() => {
        if (
          this.state !== this.#snapshotState ||
          this.#deps.now() - this.#snapshotAt >= SNAPSHOT_IDLE_MS
        )
          this.#writeSnapshot();
      }, SNAPSHOT_EVERY_MS),
      setInterval(() => this.#checkPresence(), PRESENCE_CHECK_MS),
    );
    // タブが見えるようになったら、止まっていた間の分で誰かを away にしないよう数え直す。
    if (typeof document !== "undefined") {
      const onVisible = () => {
        if (document.visibilityState === "visible") this.#reseed();
      };
      document.addEventListener("visibilitychange", onVisible);
      this.#unlisten = () => document.removeEventListener("visibilitychange", onVisible);
    }
  }

  /** 前の epoch より 1 つ大きい gm/{epoch} のセッションを作り、delayMs 後につなぎ始める。 */
  #open(minEpoch: number, delayMs: number): void {
    this.epoch = Math.max(this.#link.epoch, minEpoch) + 1;
    this.#link.epoch = this.epoch;
    // 止めた後（交代や解散で保存を消した後）は書き戻さない
    if (!this.#stopped) saveLink(this.#me.code, this.#link, this.#deps.storage);

    const session = new MoqSession(this.#me.moqUrl, this.#deps.connector);
    this.#session = session;
    this.#sessionOpenedAt = this.#deps.now();
    // つながるまでに書いたイベントとスナップショットはセッションが貯め、つながったら書く。
    this.#events = session.publish(gmPath(this.epoch), EVENTS_TRACK);
    this.#groupFrames = 0; // 新しい Track は最初のフレームで新しいグループを開く
    this.#stateTrack = session.publish(gmPath(this.epoch), STATE_TRACK);
    session.announced((path, active) => {
      if (!path.startsWith(PLAYER_PREFIX)) return;
      const pid = path.slice(PLAYER_PREFIX.length);
      if (!pid || pid === this.#me.pid || hasLeft(this.state, pid)) return;
      if (active) this.#listen(pid);
      else this.#inbox?.remove(pid);
    });
    if (this.#onGmAnnounce) session.announced(this.#onGmAnnounce);
    session.onStatus((st) => {
      this.#linkWatch.set("gm", st);
      if (st === "down") this.#reopen(session);
    });
    const begin = () => keepStarting(session, () => this.#closed || this.#session !== session);
    if (delayMs > 0) this.#reconnectTimer = setTimeout(begin, delayMs);
    else begin();
    this.#writeSnapshot();
    // 交代や解散の知らせを流した後につなぎ直したら、新しい gm/{epoch} にも流し直す（切れていた人に届くように）
    if (this.#stopped && this.#lastWord) this.#writeEvent(this.#lastWord);
  }

  /** gm/{epoch} の接続が切れた。epoch を上げた新しいセッションでつなぎ直す（状態はそのまま続ける）。 */
  #reopen(dropped: MoqSession): void {
    // 止めた後も、閉じるまで（交代や解散の知らせを残している間）はつなぎ直す
    if (this.#closed || this.#session !== dropped) return;
    dropped.close();
    const lived = this.#deps.now() - this.#sessionOpenedAt;
    this.#reconnectDelay =
      lived >= RECONNECT_STABLE_MS
        ? 0
        : Math.min(Math.max(this.#reconnectDelay * 2, RECONNECT_MIN_MS), RECONNECT_MAX_MS);
    this.#open(0, this.#reconnectDelay);
  }

  #notify(): void {
    this.#shownView = null;
    for (const fn of this.#listeners) fn();
  }

  /** 名前を変えて取り直した参加証に替え、ロビーの知らせを流し直す（新しい参加証が付いて届く）。 */
  rename(me: Pick<Me, "name" | "cert">): void {
    this.#me = { ...this.#me, name: me.name, cert: me.cert };
    this.dispatch({ type: "gmRenamed" });
  }

  /** 同じ端末の役割変更では配信を閉じず、署名付き資格とロビー表示だけを更新する。 */
  changeRole(me: Pick<Me, "role" | "roomToken" | "name" | "cert">): void {
    if (this.state.phase !== "lobby" || this.#stopped) return;
    this.#me = { ...this.#me, ...me };
    this.dispatch({ type: "gmRenamed" });
  }

  dispatch(action: GmAction): void {
    if (this.#stopped || (this.#me.role === "admin" && action.type === "start")) return;
    // 交代の知らせを流した後は何も流さない（後から流したロビーの知らせが events の新しいグループを始めると、
    // 後から購読した人には最新のグループしか届かず、交代の知らせを読めない）。
    if (this.#lastWord) return;
    if (action.type === "start") {
      // GM の言語を先頭に（Admin が始めたときは、その言語を次に）。
      const mine = this.#deps.uiLocale?.() ?? this.#me.locale;
      action = { ...action, locales: uniqueLocales([mine, ...(action.locales ?? [])]) };
    }
    const step = gmReduce(this.state, action);
    if (step.state === this.state && step.emit.length === 0) return;
    this.state = step.state;
    for (const e of step.emit) {
      if (e.type === "transfer" || e.type === "dissolved") this.#lastWord = e;
      this.#writeEvent(e);
    }
    saveGm(this.#me.code, this.state, this.#deps.storage);
    this.#requestSnapshot();
    this.#notify();
  }

  /**
   * 画面に出している表示モデル。変わったと知らせる（subscribe の関数を呼ぶ）まで同じものを返すので、
   * React は知らせのあとにだけ描き直す。
   */
  currentView(): PlayerView {
    this.#shownView ??= this.view();
    return this.#shownView;
  }

  /** GM の画面用の表示モデル（プレイヤーと同じ形）。いまの時刻で作り直す。 */
  view(): PlayerView {
    const now = this.#deps.now();
    const snap: GmSnapshot = {
      ...snapshotOf(this.state, now),
      hostRole: this.#me.role === "admin" ? "admin" : "gm",
      pid: this.#me.pid,
      seq: 0,
      epoch: Math.max(1, this.epoch),
      lastEventSeq: this.#link.eventSeq,
    };
    return applySnapshot(initialView(), snap, now);
  }

  subscribe(fn: () => void): () => void {
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  /** ここまでに書いたフレームを渡し終えるまで待つ。 */
  flush(): Promise<void> {
    this.#flushPending();
    return this.#queue;
  }

  /**
   * 状態を進めるのをやめ、lingerMs 後に接続を閉じる。
   * GM の交代や解散では、最後のイベントが Relay に届くよう少し待ってから閉じる。
   */
  close(lingerMs = 0): void {
    // 2 回目以降は何もしない（先に決めた待ち時間を短くしない）
    if (this.#stopped) return;
    this.#flushPending();
    this.#stop();
    if (lingerMs > 0) setTimeout(() => void this.#queue.then(() => this.#shut()), lingerMs);
    else this.#shut();
  }

  /**
   * GM を渡した後に閉じる。交代のイベントを交代先が受け取るまで publish を続けたいので、
   * 交代先の新しい gm/{epoch} の announce が見えてから（早くても minMs 後に）閉じる。
   * 交代先が一時的に切れていたり再読み込みしていても、戻ってきたときに交代のイベントを受け取れる
   * （見えないまま maxMs 経ったら諦めて閉じる）。
   */
  handOver(minMs: number, maxMs: number): void {
    if (this.#stopped) return;
    this.#flushPending();
    this.#stop();
    let seen = false;
    let lingered = false;
    const done = () => {
      if (seen && lingered) void this.#queue.then(() => this.#shut());
    };
    this.#onGmAnnounce = (path, active) => {
      if (!active || !path.startsWith(GM_PREFIX)) return;
      const n = Number(path.slice(GM_PREFIX.length));
      // 自分がつなぎ直して上げた epoch より大きいものだけ（交代先は前の epoch を越えて始める）
      if (!Number.isInteger(n) || n <= this.epoch) return;
      seen = true;
      done();
    };
    this.#session?.announced(this.#onGmAnnounce);
    this.#handOverTimers.push(
      setTimeout(() => {
        lingered = true;
        done();
      }, minMs),
      setTimeout(() => void this.#queue.then(() => this.#shut()), maxMs),
    );
  }

  /** 状態を進めるのをやめる（接続はまだ閉じない）。 */
  #stop(): void {
    this.#stopped = true;
    for (const t of this.#timers.splice(0)) clearInterval(t);
    // つなぎ直しの途中でも止めない（交代や解散の知らせは、つながってから書く）。閉じるときに止める。
    this.#linkWatch.close();
    this.#unlisten?.();
    this.#listeners.clear();
  }

  #shut(): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const t of this.#handOverTimers.splice(0)) clearTimeout(t);
    clearTimeout(this.#reconnectTimer);
    clearTimeout(this.#snapshotTimer);
    clearTimeout(this.#pendingTimer);
    this.#onGmAnnounce = undefined;
    this.#inbox?.close();
    this.#session?.close();
  }

  #listen(pid: string): void {
    this.#inbox?.add(pid, (e) => this.#onPlayer(e));
  }

  /**
   * しばらくメッセージの届かない人を away にする。
   * GM のタブが隠れていると、ブラウザはタイマーを 1 分おき程度に間引くが、届いたメッセージはその間も処理する。
   * そのため判定の間隔が空いても、間にメッセージを処理していればタブは動いていたとみなし、黙って途切れた人を away にする。
   */
  #checkPresence(): void {
    const now = this.#deps.now();
    const gap = this.#lastCheckAt === undefined ? 0 : now - this.#lastCheckAt;
    const first = this.#firstInboundAt;
    this.#lastCheckAt = now;
    this.#firstInboundAt = undefined;
    // 止まっていたタブが動き出すと、溜まっていたメッセージが判定の直前にまとめて届く。それは動いていた印にしない。
    const ranDuringGap = first !== undefined && now - first > PRESENCE_SUSPEND_GAP_MS;
    const suspended = gap > PRESENCE_SUSPEND_GAP_MS && !ranDuringGap;
    // GM のタブが止まっていた、または GM の接続が切れている。届いていないのは GM の側の事情なので、誰も away にしない。
    if (suspended || this.#linkWatch.down) return this.#reseed();
    for (const [pid, p] of Object.entries(this.state.players)) {
      if (p.away || hasLeft(this.state, pid)) continue;
      const seen = this.#lastSeen.get(pid);
      if (seen === undefined) this.#lastSeen.set(pid, now);
      else if (now - seen > PRESENCE_TIMEOUT_MS)
        this.dispatch({ type: "presence", pid, active: false });
    }
  }

  /** 全員の最後のメッセージの時刻を今にする。 */
  #reseed(): void {
    const now = this.#deps.now();
    this.#lastCheckAt = now;
    this.#firstInboundAt = undefined;
    for (const pid of Object.keys(this.state.players)) this.#lastSeen.set(pid, now);
  }

  /** プレイヤーのメッセージによる away の切り替え。away にするのは前の切り替えから PRESENCE_FLIP_MIN_MS 後から。 */
  #flip(pid: string, active: boolean, at: number): void {
    const p = Object.hasOwn(this.state.players, pid) ? this.state.players[pid] : undefined;
    if (!p || Boolean(p.away) !== active) return;
    if (!active && at - (this.#lastFlip.get(pid) ?? -Infinity) < PRESENCE_FLIP_MIN_MS) return;
    this.#lastFlip.set(pid, at);
    this.dispatch({ type: "presence", pid, active });
  }

  #onPlayer(e: PlayerEvent): void {
    // プレイヤーの参加証を持つ人のメッセージだけを受け付ける（GmInbox が署名と pid の一致を確かめた後）。
    const cert = this.#deps.verifier.certOf(e.pid);
    if (cert?.body.role === "admin") {
      if (
        e.type === "admin_control" &&
        e.epoch === this.#link.epoch &&
        e.phase === this.state.phase &&
        e.round === this.state.round &&
        e.gameId === this.state.gameId
      ) {
        if (e.command === "becomeGm") {
          if (this.state.phase === "lobby") this.#deps.onAdminGmRequest?.(e.pid);
        } else if (e.command === "start")
          this.dispatch({
            type: "start",
            gameId: (this.#deps.newGameId ?? newGameId)(),
            ...(e.locale ? { locales: [e.locale] } : {}),
          });
        else this.dispatch({ type: e.command });
      }
      return;
    }
    if (cert?.body.role !== "player" || e.type === "admin_control") return;
    // 部屋を出た人のメッセージは、もう何も受け付けない。
    if (hasLeft(this.state, e.pid)) return;
    const at = this.#deps.now();
    this.#firstInboundAt ??= at;
    this.#lastSeen.set(e.pid, at);
    if (e.type === "leave") {
      this.#lastSeen.delete(e.pid);
      this.dispatch({ type: "playerLeft", pid: e.pid });
      this.#inbox?.remove(e.pid);
      return;
    }
    if (e.type === "away") return this.#flip(e.pid, false, at);
    // away だった人は、何か届いた時点で戻す（提出などの処理より先に。away でなければ何も起きない）。
    this.#flip(e.pid, true, at);
    switch (e.type) {
      case "ping":
        return;
      case "join":
        // 名前は Worker が署名した参加証のものを使う。
        return this.dispatch({
          type: "playerJoined",
          pid: e.pid,
          name: cert.body.name,
          at,
          ...(e.locale ? { locale: e.locale } : {}),
        });
      case "shutter":
        return this.dispatch({ type: "shutter", round: e.round, pid: e.pid, hash: e.hash, at });
      case "submit":
        return this.dispatch({ type: "submit", round: e.round, pid: e.pid, key: e.key, at });
      case "redo":
        return this.dispatch({ type: "redo", round: e.round, pid: e.pid, active: e.active });
      case "resync":
        if (at - this.#lastResyncAt < RESYNC_MIN_MS) return;
        this.#lastResyncAt = at;
        return this.#writeSnapshot();
    }
  }

  /** イベントを書く。COALESCED の種類は、前に書いてから COALESCE_MS 経つまで待たせ、最新の 1 つだけを書く。 */
  #writeEvent(e: GmEventBody): void {
    if (COALESCED.has(e.type)) {
      // 種類の違うものを待たせていたら、順番を保つために先に書く
      if (this.#pendingEvent && this.#pendingEvent.type !== e.type) this.#flushPending();
      const wait = (this.#coalescedAt.get(e.type) ?? -Infinity) + COALESCE_MS - this.#deps.now();
      if (wait > 0 || this.#pendingEvent) {
        this.#pendingEvent = e;
        this.#pendingTimer ??= setTimeout(() => this.#flushPending(), Math.max(0, wait));
        return;
      }
      this.#coalescedAt.set(e.type, this.#deps.now());
    } else this.#flushPending();
    this.#writeEventNow(e);
  }

  /** 待たせているイベントがあれば、いま書く。 */
  #flushPending(): void {
    clearTimeout(this.#pendingTimer);
    this.#pendingTimer = undefined;
    const e = this.#pendingEvent;
    if (!e) return;
    this.#pendingEvent = undefined;
    this.#coalescedAt.set(e.type, this.#deps.now());
    this.#writeEventNow(e);
  }

  #writeEventNow(e: GmEventBody): void {
    const now = this.#deps.now();
    if (
      this.#groupFrames > 0 &&
      (e.type === "lobby" ||
        e.type === "gm_turn" ||
        this.#groupFrames >= GM_GROUP_MAX_FRAMES ||
        now - this.#groupStartedAt >= GM_GROUP_MAX_MS)
    ) {
      // 書く順は 1 本の鎖なので、区切りも同じ鎖に入れる。
      this.#groupFrames = 0;
      this.#chain(() => this.#events?.rotate());
    }
    if (this.#groupFrames === 0) this.#groupStartedAt = now;
    this.#groupFrames++;
    const seq = ++this.#link.eventSeq;
    if (!this.#stopped) saveLink(this.#me.code, this.#link, this.#deps.storage);
    // epoch は書く時点のもの（接続が切れて epoch を上げた後に書くフレームも、新しい gm/{epoch} に合わせる）。
    this.#enqueue(
      () => ({
        ...e,
        ...(e.type === "lobby" ? { hostRole: this.#me.role } : {}),
        pid: this.#me.pid,
        seq,
        epoch: this.epoch,
      }),
      (bytes) => this.#events?.write(bytes),
    );
  }

  /** 状態が変わった。前のスナップショットから SNAPSHOT_MIN_MS 経っていればすぐ、まだなら間隔の終わりに書く。 */
  #requestSnapshot(): void {
    if (this.#snapshotTimer !== undefined) return;
    const wait = this.#snapshotAt + SNAPSHOT_MIN_MS - this.#deps.now();
    if (wait <= 0) return this.#writeSnapshot();
    this.#snapshotTimer = setTimeout(() => {
      this.#snapshotTimer = undefined;
      this.#writeSnapshot();
    }, wait);
  }

  #writeSnapshot(): void {
    clearTimeout(this.#snapshotTimer);
    this.#snapshotTimer = undefined;
    // スナップショットには解散の印が無いので、解散の後に書くと受け手がロビーに戻ってしまう。
    if (this.state.dissolved) return;
    // 止めた後は書かない。ただし GM を渡した後につなぎ直したときは書く（受け手は state Track の最初の
    // フレームで新しい gm/{epoch} に乗り換えるので、無いと流し直した交代の知らせを誰も読まない）。
    if (this.#stopped && this.#lastWord?.type !== "transfer") return;
    this.#snapshotAt = this.#deps.now();
    this.#snapshotState = this.state;
    const seq = ++this.#link.snapshotSeq;
    saveLink(this.#me.code, this.#link, this.#deps.storage);
    const body: Omit<GmSnapshot, "epoch"> = {
      ...snapshotOf(this.state, this.#deps.now()),
      hostRole: this.#me.role === "admin" ? "admin" : "gm",
      pid: this.#me.pid,
      seq,
      lastEventSeq: this.#link.eventSeq,
    };
    this.#enqueue(
      (): GmSnapshot => ({ ...body, epoch: this.epoch }),
      (bytes) => this.#stateTrack?.snapshot(bytes),
    );
  }

  #enqueue(make: () => { pid: string }, write: (bytes: Uint8Array) => void): void {
    const { privateKey } = this.#deps;
    const cert = this.#me.cert;
    this.#chain(async () => write(encodeFrame(await seal(make(), privateKey, cert))));
  }

  #chain(job: () => void | Promise<void>): void {
    this.#queue = this.#queue
      .then(async () => {
        if (this.#closed) return;
        await job();
      })
      .catch((err: unknown) => console.error("GM のメッセージを送れなかった", err));
  }
}
