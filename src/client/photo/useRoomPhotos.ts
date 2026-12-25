import { useEffect, useMemo, useState } from "react";
import type { AlbumPageRef } from "../../shared/album";
import * as api from "../api";
import { loadMe } from "../game/membership";
import type { Room } from "../game/useRoom";
import { loadAlbum, publishInput, recordResults, saveAlbum, type Album } from "./album";

/** 直前のゲームの写真と、GM だけができるページの公開。 */
export interface RoomPhotos {
  album: Album;
  publishing?: { publish(): Promise<void>; unpublish(): Promise<void> } | undefined;
}

/** 届いた結果を覚えていき、保存や公開ができる写真を返す。まだ 1 ラウンドも結果を見ていなければ null。 */
export function useRoomPhotos(
  code: string,
  room: { role: Room["role"]; view: Room["view"]; me: Pick<Room["me"], "pid"> },
): RoomPhotos | null {
  const [album, setAlbum] = useState(() => loadAlbum(code));
  const mePid = room.me.pid;
  const isGm = room.role === "gm";
  const { gameId, round, results, ranking, players } = room.view;
  useEffect(() => {
    if (gameId === null || results === null) return;
    setAlbum((cur) => recordResults(cur, { gameId, round, results, ranking, players }, mePid));
  }, [gameId, round, results, ranking, players, mePid]);
  useEffect(() => {
    if (album) saveAlbum(code, album);
  }, [code, album]);

  return useMemo(() => {
    if (!album) return null;
    if (!isGm) return { album };
    const token = () => loadMe(code)?.roomToken ?? "";
    const setPage = (page: AlbumPageRef | undefined) =>
      setAlbum((cur) => (cur?.gameId === album.gameId ? { ...cur, page } : cur));
    return {
      album,
      publishing: {
        publish: async () => setPage(await api.publishAlbum(code, token(), publishInput(album))),
        unpublish: async () => {
          await api.unpublishAlbum(code, token(), album.gameId);
          setPage(undefined);
        },
      },
    };
  }, [album, isGm, code]);
}
