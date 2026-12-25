export interface Song {
  songId: string
  trackNo: number
  title: string
  artist: string
  album: string
  artistIds?: string
  albumId?: string
  /** 앨범 표지의 주소. 지니 목록에만 있고, 멜론은 앨범 ID로 서버가 찾는다 */
  coverUrl?: string
  likes?: string
  songUrl?: string
  durationSeconds?: number
}

/** 곡을 가져오는 음악 서비스 */
export type SourcePlatform = 'MELON' | 'GENIE'

export interface Playlist {
  seq: string
  title: string
  songCount: number
  songs: Song[]
  /** 목록만 읽은 상태. 곡 수가 목록 페이지에 있으면 함께 보관한다. */
  pendingSongs?: { expectedCount?: number }
  /** 없으면 멜론에서 가져온 목록이다 */
  platform?: SourcePlatform
}

export interface ExtractResult {
  playlists: Playlist[]
  extractedAt: string
}

/** 이전 대상 플랫폼 */
export type TargetPlatform = 'spotify' | 'ytmusic'

export type MelonSessionStatus =
  | 'LOGGED_IN'
  | 'LOGGED_OUT'
  | 'PLAYLIST_IDS_NOT_FOUND'
  | 'UNKNOWN'

export interface MelonSessionResult {
  status: MelonSessionStatus
  playlistCount?: number
  error?: string
}

/** 팝업 → 콘텐츠 스크립트 */
export interface CheckMelonSessionRequest {
  type: 'CHECK_MELON_SESSION'
  /** 팝업이 chrome.cookies(MLCP)에서 확보한 memberKey. 페이지 무관하게 본인 목록 조회에 사용 */
  memberKey?: string
}

export type PlaylistRead = { type: 'list' } | { type: 'songs'; playlists: Playlist[] }

export interface ExtractAllRequest {
  type: 'EXTRACT_ALL'
  memberKey?: string
  read?: PlaylistRead
}

export type ContentRequest = CheckMelonSessionRequest | ExtractAllRequest

/** 콘텐츠 스크립트 → 팝업 */
export type CheckMelonSessionResponse =
  | { ok: true; result: MelonSessionResult }
  | { ok: false; error: string }

export type ExtractAllResponse =
  | { ok: true; result: ExtractResult }
  | { ok: false; error: string }
