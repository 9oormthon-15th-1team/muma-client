import { platformPrefix } from '../service/client'
import type { Playlist } from './types'

// 추출 곡 선택 키: 같은 곡이 여러 플레이리스트에 있을 수 있어 플레이리스트 스코프로 구분한다.
export function songSelectionKey(playlistSeq: string, songId: string): string {
  return `${playlistSeq}:${songId}`
}

// 같은 곡이 한 목록에 여러 번 있을 수 있어 순서를 포함한 키로 선택을 저장한다.
// 키는 서버의 곡 키(itemKey)와 같아야 한다.
export const songKeys = (p: Playlist) => p.songs.map((s, i) => ({ key: `${platformPrefix(p.platform)}${p.seq}:${i + 1}:${s.songId}`, songId: s.songId }))

export const pendingPlaylistKey = (p: Playlist) => `playlist:${platformPrefix(p.platform)}${p.seq}`

/** 아직 곡을 읽지 않은 목록. 곡이 없다고 적힌 목록은 읽을 것이 없으므로 뺀다 */
export const needsSongs = (p: Playlist) => !!p.pendingSongs && p.pendingSongs.expectedCount !== 0

/** 백그라운드가 읽은 곡(muma_songs_v2). 백그라운드만 쓰고, 팝업은 목록(muma_draft_v2)에 합쳐서 보여 준다 */
export interface LoadedSongs {
  /** 어느 가져오기의 곡인지. 목록의 extractedAt과 같아야 한다 */
  extractedAt: string
  playlists: Playlist[]
  done: boolean
}

export function withSongs(playlists: Playlist[], loaded: Playlist[]): Playlist[] {
  const bySeq = new Map(loaded.map((p) => [p.seq, p]))
  return playlists.map((p) => (p.pendingSongs && bySeq.get(p.seq)) || p)
}

/** 목록 하나로 저장한 선택을 곡마다의 선택으로 바꾼다. 이미 바꾼 목록은 그대로 둔다 */
export function withSongSelection(selected: Record<string, boolean>, loaded: Playlist[]): Record<string, boolean> {
  const next = { ...selected }
  for (const playlist of loaded) {
    const key = pendingPlaylistKey(playlist)
    if (!(key in next)) continue
    for (const song of songKeys(playlist)) next[song.key] = next[key]
    delete next[key]
  }
  return next
}
