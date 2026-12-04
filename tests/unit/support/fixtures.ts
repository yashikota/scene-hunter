// テストで使う、形の正しい資格（参加証、交代証、Me）の雛形。中身の署名は本物ではない。
import type { Me } from "../../../src/client/game/membership";
import type { Cert, CertBody, TransferBody, TransferCert } from "../../../src/shared/cert";

export { ROOM } from "../moqKeys";
import { ROOM } from "../moqKeys";

export const fakeCert = (o: Partial<CertBody> = {}): Cert => ({
  body: {
    room: ROOM,
    pid: "p",
    name: "p",
    role: "player",
    pubkey: "pk",
    iat: 0,
    exp: 2000,
    ...o,
  },
  sig: "sig",
});

export const fakeTransfer = (o: Partial<TransferBody> = {}): TransferCert => ({
  body: { room: ROOM, from: "gm", to: "p", iat: 0, exp: 2000, ...o },
  sig: "sig",
});

export const makeMe = (o: Partial<Me> = {}): Me => ({
  code: ROOM,
  pid: "p",
  name: "p",
  role: "player",
  roomToken: "t",
  cert: fakeCert(),
  privateKey: "",
  pubkey: "pk",
  moqUrl: "https://relay/x",
  locale: "ja",
  rounds: 3,
  limitSec: 60,
  seq: 0,
  ...o,
});
