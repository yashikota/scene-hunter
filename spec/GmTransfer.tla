---------------------------- MODULE GmTransfer ----------------------------
(***************************************************************************)
(* GM の交代の手順のモデル（src/client/game/gmEngine.ts の handOver と、    *)
(* playerEngine.ts の交代の受け取り・GM の乗り換え）。                      *)
(*                                                                         *)
(* 前の GM は交代の知らせ（transfer）を gm/{epoch} の events に流し、交代先 *)
(* がそれを読んで GM の参加証を取り直し（claim）、新しい epoch で GM として *)
(* 始める。プレイヤーは state Track の最初のスナップショットでその epoch に *)
(* 乗り、events は「最新のグループ」だけを読む（MoQ の購読の仕組み）。     *)
(* 回線は MaxDrops 回まで切れ、切れたプレイヤーはいずれ戻ってくる。        *)
(*                                                                         *)
(* 確かめること                                                            *)
(* - Liveness：交代を始めたら、いずれ交代先が GM になり、全員が新しい GM に *)
(*   従う（HandOverCompletes）                                             *)
(* - Safety：前の GM が交代の知らせを流す前に新しい GM が動き出さない      *)
(*   （OneGm）。新しい GM に従った人は前の GM に戻らない（NoFallBack）     *)
(*                                                                         *)
(* 定数 FREEZE_AFTER_TRANSFER などは、DST で見つけて直したバグの有無を切り *)
(* 替える。全部 TRUE が今のコード（GmTransfer.cfg）。どれか 1 つを FALSE に *)
(* すると Liveness が破れることを bugs/*.cfg で確かめる（scripts/tlc.sh）。 *)
(* モデルが甘くてバグを見逃していないことの確認になる。                    *)
(***************************************************************************)
EXTENDS Naturals

CONSTANTS
    Players,        \* プレイヤー（交代先を含む）
    Target,         \* 交代先
    MaxDrops,       \* 回線が切れる回数の上限（状態を有限にする）
    \* 交代の知らせを流した後は、参加の知らせが来てもロビーの知らせ（新しいグループ）を流さない
    FREEZE_AFTER_TRANSFER,
    \* 交代の知らせを流した後も、閉じるまでは回線が切れたらつなぎ直し、知らせを流し直す
    RECONNECT_AFTER_STOP,
    \* つなぎ直した gm/{epoch} にスナップショットも書く（無いとプレイヤーはその epoch に乗らない）
    SNAPSHOT_AFTER_TRANSFER,
    \* 交代先が GM として announce したのが見えるまで閉じない（決まった時間では閉じない）
    CLOSE_WAITS_FOR_NEW,
    \* 交代の知らせを受け損ねたプレイヤーも、後から出た GM の参加証を持つ人に乗り換える
    FOLLOW_NEWER_CERT

ASSUME Target \in Players
ASSUME MaxDrops \in Nat

Epochs == 1..(MaxDrops + 1)

VARIABLES
    phase,   \* 前の GM："active"（交代前）| "frozen"（交代の知らせを流した後）| "closed"
    up,      \* 前の GM の回線がつながっているか
    epoch,   \* 前の GM がいま publish している gm/{epoch}
    latest,  \* epoch ごとの、events の最新のグループに入っている知らせ
    snap,    \* スナップショットのある epoch
    newGm,   \* 交代先が GM として始めたか
    conn,    \* プレイヤーごとの回線
    follow,  \* プレイヤーごとに従っている GM："old" | "new"
    drops    \* ここまでに切れた回数

vars == <<phase, up, epoch, latest, snap, newGm, conn, follow, drops>>

TypeOK ==
    /\ phase \in {"active", "frozen", "closed"}
    /\ up \in BOOLEAN
    /\ epoch \in Epochs
    /\ latest \in [Epochs -> SUBSET {"lobby", "transfer"}]
    /\ snap \subseteq Epochs
    /\ newGm \in BOOLEAN
    /\ conn \in [Players -> BOOLEAN]
    /\ follow \in [Players -> {"old", "new"}]
    /\ drops \in 0..MaxDrops

Init ==
    /\ phase = "active"
    /\ up = TRUE
    /\ epoch = 1
    /\ latest = [e \in Epochs |-> {}]
    /\ snap = {1}
    /\ newGm = FALSE
    /\ conn = [p \in Players |-> TRUE]
    /\ follow = [p \in Players |-> "old"]
    /\ drops = 0

(* 誰かが入ってきて、GM がロビーの知らせを流す。ロビーの知らせは events の新しいグループを始める。 *)
Lobby ==
    /\ \/ phase = "active"
       \/ phase = "frozen" /\ ~FREEZE_AFTER_TRANSFER
    /\ latest' = [latest EXCEPT ![epoch] = {"lobby"}]
    /\ UNCHANGED <<phase, up, epoch, snap, newGm, conn, follow, drops>>

(* GM が交代の知らせを流す（roomActions.transfer → gmEngine.handOver）。 *)
Transfer ==
    /\ phase = "active"
    /\ phase' = "frozen"
    /\ latest' = [latest EXCEPT ![epoch] = @ \cup {"transfer"}]
    /\ UNCHANGED <<up, epoch, snap, newGm, conn, follow, drops>>

OldDrop ==
    /\ up
    /\ phase # "closed"
    /\ drops < MaxDrops
    /\ up' = FALSE
    /\ drops' = drops + 1
    /\ UNCHANGED <<phase, epoch, latest, snap, newGm, conn, follow>>

(* 切れたら epoch を上げてつなぎ直す。交代の後なら、交代の知らせを新しい epoch に流し直す。 *)
OldReopen ==
    /\ ~up
    /\ \/ phase = "active"
       \/ phase = "frozen" /\ RECONNECT_AFTER_STOP
    /\ epoch + 1 \in Epochs
    /\ epoch' = epoch + 1
    /\ up' = TRUE
    /\ latest' = [latest EXCEPT ![epoch + 1] = IF phase = "frozen" THEN {"transfer"} ELSE {}]
    /\ snap' = IF phase = "active" \/ SNAPSHOT_AFTER_TRANSFER THEN snap \cup {epoch + 1} ELSE snap
    /\ UNCHANGED <<phase, newGm, conn, follow, drops>>

(* 前の GM が閉じる。今のコードは交代先の announce が見えてから（つながっているときだけ見える）。 *)
OldClose ==
    /\ phase = "frozen"
    /\ IF CLOSE_WAITS_FOR_NEW THEN newGm /\ up ELSE TRUE
    /\ phase' = "closed"
    /\ up' = FALSE
    /\ UNCHANGED <<epoch, latest, snap, newGm, conn, follow, drops>>

PlayerDrop(p) ==
    /\ conn[p]
    /\ drops < MaxDrops
    /\ conn' = [conn EXCEPT ![p] = FALSE]
    /\ drops' = drops + 1
    /\ UNCHANGED <<phase, up, epoch, latest, snap, newGm, follow>>

PlayerBack(p) ==
    /\ ~conn[p]
    /\ conn' = [conn EXCEPT ![p] = TRUE]
    /\ UNCHANGED <<phase, up, epoch, latest, snap, newGm, follow, drops>>

(* 前の GM のいまの epoch にスナップショットで乗り、events の最新のグループで交代の知らせを読む。 *)
PlayerRead(p) ==
    /\ conn[p]
    /\ up
    /\ follow[p] = "old"
    /\ epoch \in snap
    /\ "transfer" \in latest[epoch]
    /\ follow' = [follow EXCEPT ![p] = "new"]
    /\ UNCHANGED <<phase, up, epoch, latest, snap, newGm, conn, drops>>

(* 交代先が交代の知らせを読んでいたら、GM の参加証を取り直して新しい epoch で GM として始める。 *)
Claim ==
    /\ ~newGm
    /\ conn[Target]
    /\ follow[Target] = "new"
    /\ newGm' = TRUE
    /\ UNCHANGED <<phase, up, epoch, latest, snap, conn, follow, drops>>

(* 交代の知らせを受け損ねた人が、新しい GM の（後から出た）参加証を見て乗り換える。 *)
FollowNewer(p) ==
    /\ FOLLOW_NEWER_CERT
    /\ conn[p]
    /\ newGm
    /\ follow[p] = "old"
    /\ follow' = [follow EXCEPT ![p] = "new"]
    /\ UNCHANGED <<phase, up, epoch, latest, snap, newGm, conn, drops>>

Next ==
    \/ Lobby
    \/ Transfer
    \/ OldDrop
    \/ OldReopen
    \/ OldClose
    \/ Claim
    \/ \E p \in Players : PlayerDrop(p) \/ PlayerBack(p) \/ PlayerRead(p) \/ FollowNewer(p)

(* 切断・参加の知らせ・交代の開始は起きなくてもよい（公平性なし）。それ以外の進む動作は、できる限りいずれ起きる。 *)
Fairness ==
    /\ WF_vars(OldReopen)
    /\ WF_vars(OldClose)
    /\ WF_vars(Claim)
    /\ \A p \in Players : WF_vars(PlayerBack(p)) /\ WF_vars(PlayerRead(p)) /\ WF_vars(FollowNewer(p))

Spec == Init /\ [][Next]_vars /\ Fairness

----------------------------------------------------------------------------
OneGm == newGm => phase # "active"

NoFallBack == [][\A p \in Players : follow[p] = "new" => follow'[p] = "new"]_vars

Done == newGm /\ \A p \in Players : follow[p] = "new"

HandOverCompletes == (phase # "active") ~> Done
=============================================================================
