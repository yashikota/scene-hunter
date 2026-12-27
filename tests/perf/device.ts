import { MessageChannel, type MessagePort } from "node:worker_threads";
import type { Me } from "../../src/client/game/membership";
import { createMoqNetConnector, type MoqConnector } from "../../src/client/moq/session";
import type { Identity, OpenRequest } from "./messages";
import { PortTransport } from "./portTransport";

export const ROOM = "123456";

/** 端末が覚えている自分の情報。 */
export function meOf(id: Identity, role: Me["role"], gmPid: string): Me {
  return {
    code: ROOM,
    pid: id.pid,
    name: id.cert.body.name,
    role,
    roomToken: "t",
    cert: id.cert,
    privateKey: "",
    pubkey: id.cert.body.pubkey,
    moqUrl: "https://relay.test/",
    locale: "ja",
    rounds: 1,
    limitSec: 180,
    seq: 0,
    gmPid,
  };
}

/** 本番と同じ connector を、Relay のスレッドにつながる回線で使う。 */
export function portConnector(relay: MessagePort, label: string): MoqConnector {
  return createMoqNetConnector({
    transport: () => {
      const { port1, port2 } = new MessageChannel();
      const request: OpenRequest = { label, port: port2 };
      relay.postMessage(request, [port2]);
      return new PortTransport(port1, "client");
    },
  });
}
