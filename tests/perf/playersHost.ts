import type { MessagePort } from "node:worker_threads";
import { PlayerEngine } from "../../src/client/game/playerEngine";
import { EnvelopeVerifier } from "../../src/shared/envelope";
import { meOf, portConnector, ROOM } from "./device";
import type { FromWorker, ToPlayers, ViewSummary, WorkerInit } from "./messages";

/** 画面の様子を知らせる間隔。 */
const REPORT_MS = 50;

/** プレイヤーの端末のスレッド：受け持った人数分の本物の PlayerEngine を動かす。 */
export function hostPlayers(
  parent: MessagePort,
  init: Extract<WorkerInit, { role: "players" }>,
): void {
  const players = new Map(
    init.ids.map((id) => [
      id.pid,
      new PlayerEngine(meOf(id, "player", init.gmPid), {
        connector: portConnector(init.relay, id.pid),
        verifier: new EnvelopeVerifier(init.serverPub, ROOM, () => Math.floor(Date.now() / 1000)),
        privateKey: id.kp.privateKey,
        serverPub: init.serverPub,
        now: () => Date.now(),
        saveSeq: () => {},
        saveGmPid: () => {},
        onTransferToMe: () => {},
      }),
    ]),
  );
  const summary = (p: PlayerEngine): ViewSummary => ({
    phase: p.view.phase,
    players: p.view.players.length,
    hints: p.view.hints.length,
    submitted: p.view.submitted.length,
    photos: p.view.results?.photos.length ?? 0,
    final: p.view.final?.length ?? 0,
  });
  const reply = (m: FromWorker) => parent.postMessage(m, []);
  setInterval(
    () =>
      reply({
        type: "views",
        views: Object.fromEntries([...players].map(([pid, p]) => [pid, summary(p)])),
      }),
    REPORT_MS,
  );
  parent.on("message", (m: ToPlayers) => {
    if (m.type === "join") {
      for (const p of players.values()) p.start();
      return;
    }
    for (const [pid, bodies] of Object.entries(m.bodies))
      for (const body of bodies) players.get(pid)?.send(body);
  });
}
