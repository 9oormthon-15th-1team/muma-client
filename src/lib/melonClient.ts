import { parseSongList, parsePlaylistSeqs } from './melonParser'
import type { ExtractResult, MelonSessionResult, MelonSessionStatus, Playlist, PlaylistRead } from './types'

const PLAYLIST_LIST_PATH = '/mymusic/playlist/mymusicplaylist_list.htm'

const EXCEPTION_MARK = 'mymusiccommon_exception'
// 멜론 로그인 페이지(accounts.melon.com)에만 나타나는 신호.
// 도메인 문자열은 모든 멜론 페이지의 공통 스크립트 주소에도 들어 있으므로 본문이 아닌 최종 URL로만 판별한다.
const LOGIN_HOST = 'accounts.melon.com'
const LOGIN_MARKERS = ['login_form', 'member-login', '카카오계정 로그인']

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function unique(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)))
}

function getCookieValue(name: string): string {
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'))
  if (!match) return ''
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

/**
 * 멜론 `MLCP` 쿠키 값(Base64)에서 memberKey(첫 필드)를 디코드한다. 순수 함수라
 * 콘텐츠 스크립트(document.cookie)·팝업(chrome.cookies) 양쪽에서 재사용한다.
 *
 * MLCP = Base64( "memberKey;memberId;memberDjYn;...;cookieLoginType" ). 표준 base64라 atob로 디코드.
 */
export function memberKeyFromMlcp(rawCookieValue: string | null | undefined): string | null {
  if (!rawCookieValue) return null
  try {
    let value = rawCookieValue
    try {
      value = decodeURIComponent(rawCookieValue)
    } catch {
      // 이미 디코드된 값이면 그대로 사용
    }
    const base64 = value.replace(/[^A-Za-z0-9+/=]/g, '')
    const memberKey = atob(base64).split(';')[0]?.trim()
    return memberKey && /^\d+$/.test(memberKey) ? memberKey : null
  } catch {
    return null
  }
}

/**
 * 로그인한 사용자의 memberKey를 현재 문서의 쿠키에서 추출한다(콘텐츠 스크립트용).
 * 멜론은 로그인 시 memberKey를 `keyCookie` 쿠키에 평문 숫자로 저장한다(우선 사용).
 * 폴백으로 `MLCP`(base64) 첫 필드를 디코드한다. 로그아웃이면 둘 다 없으므로 null.
 */
export function getMemberKeyFromCookie(): string | null {
  const direct = getCookieValue('keyCookie').trim()
  if (/^\d+$/.test(direct)) return direct
  return memberKeyFromMlcp(getCookieValue('MLCP'))
}

function getPlaylistListUrlCandidates(memberKeyArg?: string): string[] {
  const memberKey =
    memberKeyArg ?? // 팝업에서 chrome.cookies로 확보한 memberKey (가장 신뢰)
    getMemberKeyFromCookie() ?? // 콘텐츠 스크립트 document.cookie
    new URLSearchParams(location.search).get('memberKey') ??
    document.documentElement.outerHTML.match(/memberKey=(\d+)/)?.[1] ??
    undefined
  const currentPath = `${location.pathname}${location.search}`

  return unique([
    // 이미 플레이리스트 목록 페이지면 그 URL 그대로 사용
    location.pathname === PLAYLIST_LIST_PATH ? currentPath : '',
    // 검출한 memberKey로 본인 목록 조회 (확인된 동작 URL)
    memberKey ? `${PLAYLIST_LIST_PATH}?memberKey=${memberKey}` : '',
  ])
}

async function fetchText(url: string, referrer?: string): Promise<string> {

  const res = await fetch(url, {
    credentials: 'include',
    cache: 'no-store', // 로그아웃/재로그인이 즉시 반영되도록 캐시 사용 금지
    ...(referrer ? { referrer } : {}),
  })

  if (!res.ok) throw new Error(`멜론 요청 실패 (HTTP ${res.status})`)
  // 비로그인 시 예외 페이지로 리다이렉트되는지 최종 URL로 감지
  if (res.url.includes(EXCEPTION_MARK)) {
    throw new Error('NOT_LOGGED_IN')
  }
  const html = await res.text()

  if (classifyMelonSessionHtml(res.url, html) === 'LOGGED_OUT') {
    throw new Error('NOT_LOGGED_IN')
  }
  return html
}

async function fetchTextRaw(url: string): Promise<{ finalUrl: string; html: string; ok: boolean; status: number }> {

  const res = await fetch(url, { credentials: 'include', cache: 'no-store' })
  const html = await res.text()

  return { finalUrl: res.url, html, ok: res.ok, status: res.status }
}

export function classifyMelonSessionHtml(finalUrl: string, html: string): MelonSessionStatus {
  // 비로그인: 세션 URL이 예외 페이지로 리다이렉트되거나 멜론 로그인 페이지로 이동.
  // 참고: 멜론은 비로그인 사용자에게도 returnType=NOTEXIST + "탈퇴한 회원입니다." 문구를
  // 내려주므로, 그 문구로는 실제 탈퇴 여부를 구분할 수 없다 → 모두 LOGGED_OUT로 처리.
  if (finalUrl.includes(EXCEPTION_MARK) || html.includes(EXCEPTION_MARK)) return 'LOGGED_OUT'
  if (finalUrl.includes(LOGIN_HOST)) return 'LOGGED_OUT'
  if (LOGIN_MARKERS.some((marker) => finalUrl.includes(marker) || html.includes(marker))) {
    return 'LOGGED_OUT'
  }
  return 'LOGGED_IN'
}

export async function fetchPlaylistListHtml(memberKey?: string): Promise<string> {
  const candidates = getPlaylistListUrlCandidates(memberKey)


  let lastError: unknown
  for (const url of candidates) {
    try {
      return await fetchText(url)
    } catch (err) {
      lastError = err

    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

export async function checkMelonSession(memberKey?: string): Promise<MelonSessionResult> {
  // 로그인 진위 = MLCP 쿠키의 memberKey 존재. (팝업이 chrome.cookies로 확보해 전달하거나,
  // 콘텐츠 스크립트 document.cookie에서 직접 확보) memberKey가 없으면 로그아웃.
  // memberKey 없는 bare URL은 로그인 상태에서도 NOTEXIST 예외로 빠지므로 사용하지 않는다.
  const key = memberKey ?? getMemberKeyFromCookie()

  if (!key) {
    return { status: 'LOGGED_OUT' }
  }

  // 로그인 확인됨 → 본인 memberKey로 플레이리스트 개수 조회
  try {
    const { finalUrl, html, ok } = await fetchTextRaw(
      `${PLAYLIST_LIST_PATH}?memberKey=${encodeURIComponent(key)}`,
    )
    if (!ok) {
      // 로그인은 됐으나 목록 조회 실패 → 로그아웃으로 오인하지 않음
      return { status: 'PLAYLIST_IDS_NOT_FOUND', playlistCount: 0 }
    }
    if (classifyMelonSessionHtml(finalUrl, html) === 'LOGGED_OUT') {
      return { status: 'LOGGED_OUT' }
    }
    const refs = parsePlaylistSeqs(html)
    return refs.length > 0
      ? { status: 'LOGGED_IN', playlistCount: refs.length }
      : { status: 'PLAYLIST_IDS_NOT_FOUND', playlistCount: 0 }
  } catch (err) {

    // 네트워크 오류 등 — 로그인 자체는 쿠키로 확인됨
    return { status: 'PLAYLIST_IDS_NOT_FOUND', playlistCount: 0 }
  }
}

export async function fetchSongListHtml(seq: string): Promise<string> {
  const enc = encodeURIComponent(seq)
  const url = `/mymusic/playlist/mymusicplaylistview_listSong.htm?plylstSeq=${enc}`
  const referrer = `${location.origin}/mymusic/playlist/mymusicplaylistview_inform.htm?plylstSeq=${enc}`
  return fetchText(url, referrer)
}

export async function fetchPagedSongListHtml(seq: string, startIndex: number): Promise<string> {
  const enc = encodeURIComponent(seq)
  const url = `/mymusic/playlist/mymusicplaylistview_listPagingSong.htm?plylstSeq=${enc}&startIndex=${startIndex}&pageSize=50`
  const referrer = `${location.origin}/mymusic/playlist/mymusicplaylistview_inform.htm?plylstSeq=${enc}`
  return fetchText(url, referrer)
}

export async function fetchPlaylistSongs(seq: string) {
  const firstHtml = await fetchSongListHtml(seq)
  const songs = parseSongList(firstHtml)
  if (songs.length === 0 && !firstHtml.includes('곡이 없습니다') && !firstHtml.includes('<tbody') && !firstHtml.includes('list_song')) throw new Error('SONG_PAGE_UNRECOGNIZED')
  const declared = firstHtml.match(/수록곡[\s\S]{0,150}?class=["']cnt["'][^>]*>\s*\(([\d,]+)\)/)?.[1]
  const expected = declared ? Number(declared.replace(/,/g, '')) : undefined


  const seen = new Set([songs.map(s => `${s.trackNo}:${s.songId}`).join('|')])
  // 적힌 곡 수만큼 읽었으면 빈 페이지를 확인하지 않는다. 곡 수를 모르면 빈 페이지가 나올 때까지 읽는다.
  for (let startIndex = 51; songs.length !== expected; startIndex += 50) {
    if (startIndex > 10001) throw new Error('PLAYLIST_TOO_LARGE')
    const html = await fetchPagedSongListHtml(seq, startIndex)
    const pageSongs = parseSongList(html)


    if (pageSongs.length === 0) {
      if (!html.includes('<tbody') && !html.includes('list_song') && !html.includes('곡이 없습니다')) throw new Error('SONG_PAGE_UNRECOGNIZED')
      break
    }
    const signature = pageSongs.map(s => `${s.trackNo}:${s.songId}`).join('|')
    if (seen.has(signature)) throw new Error('REPEATED_SONG_PAGE')
    seen.add(signature)
    songs.push(...pageSongs)
    await sleep(200)
  }

  if (expected !== undefined && songs.length !== expected) throw new Error('SONG_COUNT_MISMATCH')
  return songs.map((song, index) => ({ ...song, trackNo: index + 1 }))
}

export async function extractAll(memberKey?: string, read?: PlaylistRead): Promise<ExtractResult> {
  // 쿠키가 남아 있어도 세션이 만료됐으면 목록 탭이 로그인 사이트로 이동한다. 그곳에는 목록 주소가 없어 요청하면 404가 된다.
  if (location.hostname === LOGIN_HOST) throw new Error('NOT_LOGGED_IN')
  const refs = read?.type === 'songs' ? read.playlists : parsePlaylistSeqs(await fetchPlaylistListHtml(memberKey))
  if (refs.length === 0) {
    throw new Error('PLAYLIST_IDS_NOT_FOUND')
  }
  const extractedAt = new Date().toISOString()
  if (read?.type === 'list') {
    return { extractedAt, playlists: refs.map(({ seq, title }) => ({ seq, title, songCount: 0, songs: [], pendingSongs: {} })) }
  }
  const playlists: Playlist[] = []
  for (const ref of refs) {
    let songs: Awaited<ReturnType<typeof fetchPlaylistSongs>>
    try {
      songs = await fetchPlaylistSongs(ref.seq)
    } catch (e) {
      // 고른 목록의 곡을 읽을 때는 읽지 못한 목록만 빼고 돌려준다. 로그인이 풀린 것이면 모두 읽을 수 없다.
      if (read?.type !== 'songs' || (e instanceof Error && e.message === 'NOT_LOGGED_IN')) throw e
      continue
    }

    playlists.push({
      seq: ref.seq,
      title: ref.title,
      songCount: songs.length,
      songs,
    })
    await sleep(300) // rate-limit 회피
  }
  return { playlists, extractedAt }
}
