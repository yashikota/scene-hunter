// anticheat.spec.ts の第三者がブラウザの中で使う道具。void dev が /tests/e2e/browser/forgeTools.ts として配り、
// ページの中で import すると window.__shForge に入る（page.evaluate からは型の付いた window 経由で呼ぶ）。
// 封筒の作り方とフレームの形はアプリのモジュールをそのまま使う。
import type { Cert } from "../../../src/shared/cert";
import {
  exportPublicKey,
  generateKeyPair,
  importPrivateKey,
  sign,
} from "../../../src/shared/crypto";
import { seal } from "../../../src/shared/envelope";
import { loadLink } from "../../../src/client/game/gmPersist";
import { loadMe } from "../../../src/client/game/membership";
import { encodeFrame } from "../../../src/client/game/wire";
import { EVENTS_TRACK, STATE_TRACK, gmPath } from "../../../src/client/moq/paths";
import {
  MoqSession,
  createMoqNetConnector,
  type FrameWriter,
} from "../../../src/client/moq/session";

export interface StoredGm {
  pid: string;
  cert: Cert;
  privateKey: string;
  moqUrl: string;
  /** いまの gm/{epoch} の epoch。 */
  epoch: number;
}

export interface ForgeInput {
  body: { pid: string; [key: string]: unknown };
  cert?: Cert | undefined;
  /** 省けば第三者自身の鍵で署名する。 */
  privateKey?: string | undefined;
  /** 部屋の番号。あれば、自分で署名した GM の参加証を付ける。 */
  fakeGmCert?: string | undefined;
}

let tracks: { state: FrameWriter; events: FrameWriter } | undefined;

/** GM のページで、保存されている GM の資格と epoch を読む。 */
function readGm(code: string): StoredGm {
  const me = loadMe(code);
  if (!me) throw new Error(`no stored membership for ${code}`);
  return {
    pid: me.pid,
    cert: me.cert,
    privateKey: me.privateKey,
    moqUrl: me.moqUrl,
    epoch: loadLink(code).epoch,
  };
}

/** gm/{epoch} の state と events を publish し始める。 */
async function startForger(moqUrl: string, epoch: number): Promise<void> {
  const session = new MoqSession(moqUrl, createMoqNetConnector());
  await session.start();
  tracks = {
    state: session.publish(gmPath(epoch), STATE_TRACK),
    events: session.publish(gmPath(epoch), EVENTS_TRACK),
  };
}

/** 封筒を作って state（スナップショット）と events に流す。 */
async function forge({ body, cert, privateKey, fakeGmCert }: ForgeInput): Promise<void> {
  if (!tracks) throw new Error("startForger first");
  let key: CryptoKey;
  let attached = cert;
  if (privateKey) {
    key = await importPrivateKey(privateKey);
  } else {
    const pair = await generateKeyPair();
    key = pair.privateKey;
    if (fakeGmCert) {
      const now = Math.floor(Date.now() / 1000);
      const certBody = {
        room: fakeGmCert,
        pid: body.pid,
        name: "forger",
        role: "gm" as const,
        pubkey: await exportPublicKey(pair.publicKey),
        iat: now,
        exp: now + 3600,
      };
      attached = { body: certBody, sig: await sign(key, { typ: "cert", body: certBody }) };
    }
  }
  const frame = encodeFrame(await seal(body, key, attached));
  tracks.state.snapshot(frame);
  tracks.events.write(frame);
}

const tools = { readGm, startForger, forge };
export type ForgeTools = typeof tools;
window.__shForge = tools;
