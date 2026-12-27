import type { MessagePort } from "node:worker_threads";
import { MemRelay } from "../dst/memRelay";
import type { FromWorker, OpenRequest, ToRelay, Traffic, WorkerInit } from "./messages";
import { PortTransport } from "./portTransport";

/** Relay のスレッド：DST と同じメモリの Relay に、ほかのスレッドの端末をつなぐ。 */
export function hostRelay(parent: MessagePort, init: Extract<WorkerInit, { role: "relay" }>): void {
  const relay = new MemRelay((_channel, fn) => void setImmediate(fn));
  let traffic = new Map<string, Traffic>();
  const count = (label: string, dir: keyof Traffic, bytes: number) => {
    const t = traffic.get(label) ?? { down: 0, up: 0 };
    t[dir] += bytes;
    traffic.set(label, t);
  };
  for (const port of init.ports) {
    port.on("message", ({ label, port: line }: OpenRequest) => {
      relay.accept(
        new PortTransport(line, "relay", {
          sent: (n) => count(label, "down", n),
          received: (n) => count(label, "up", n),
        }),
      );
    });
  }
  const reply = (m: FromWorker) => parent.postMessage(m, []);
  parent.on("message", (m: ToRelay) => {
    if (m.type === "traffic") return reply({ type: "traffic", traffic });
    traffic = new Map();
    reply({ type: "reset" });
  });
}
