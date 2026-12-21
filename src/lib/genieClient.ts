import type { ExtractResult, Playlist, PlaylistRead, Song } from './types'

// 지니 마이뮤직의 플레이리스트를 읽는다. 지니 도메인(콘텐츠 스크립트)에서 로그인 쿠키로 요청한다.
// 목록: /myMusic/myMusicPlayList, 곡: /myMusic/myfolder?mxnm=목록ID, 둘 다 pg로 페이지를 넘긴다.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
// 지니는 짧은 시간에 요청이 몰리면 응답을 멈추므로 요청 사이에 쉰다.
const REQUEST_GAP_MS = 400
const MAX_PAGES = 200

function clean(value: string | null | undefined): string {
  return (value ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim()
}

export interface GeniePlaylistRef {
  seq: string
  title: string
  /** 목록 화면에 적힌 곡 수 */
  songCount?: number
}

/** 로그인하지 않으면 마이뮤직 대신 홈 화면이 오므로 플레이리스트 영역이 없다. */
export function isGenieLoggedIn(html: string): boolean {
  return html.includes('wrap_md_playlist')
}

export function parseGeniePlaylists(html: string): GeniePlaylistRef[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const refs: GeniePlaylistRef[] = []
  for (const item of Array.from(doc.querySelectorAll('ul.md_playlist > li'))) {
    const link = item.querySelector<HTMLAnchorElement>('.item_info .title a[href*="mxnm="]')
    const seq = link?.getAttribute('href')?.match(/mxnm=(\d+)/)?.[1]
    if (!link || !seq) continue
    const count = clean(item.querySelector('.status .num')?.textContent).match(/([\d,]+)곡/)?.[1]
    refs.push({ seq, title: clean(link.textContent), songCount: count ? Number(count.replace(/,/g, '')) : undefined })
  }
  return refs
}

/** 표지 주소는 이미지 서버를 생략한 채 적혀 있기도 하다. 앨범 표지가 아닌 주소는 버린다. */
function genieCoverUrl(src: string | null | undefined): string | undefined {
  const path = src?.match(/^(?:(?:https?:)?\/\/image\.genie\.co\.kr)?(\/y\/image\/img_album\/[^?#]+)/i)?.[1]
  return path && `https://image.genie.co.kr${path}`
}

export function parseGenieSongs(html: string): Song[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const songs: Song[] = []
  for (const row of Array.from(doc.querySelectorAll('tr.list[songid]'))) {
    const songId = clean(row.getAttribute('songid'))
    // 제목 링크 안에 19금·TITLE 같은 표시(span.icon)가 함께 들어 있어 빼고 읽는다.
    const titleLink = row.querySelector('a.title')
    titleLink?.querySelectorAll('.icon').forEach((mark) => mark.remove())
    const title = clean(titleLink?.textContent)
    if (!/^\d+$/.test(songId) || !title) continue
    const artistLink = row.querySelector('a.artist')
    const albumLink = row.querySelector('a.albumtitle')
    songs.push({
      songId,
      trackNo: songs.length + 1,
      title,
      artist: clean(artistLink?.textContent),
      album: clean(albumLink?.textContent),
      artistIds: artistLink?.getAttribute('onclick')?.match(/fnViewArtist\((\d+)\)/)?.[1],
      albumId: albumLink?.getAttribute('onclick')?.match(/fnViewAlbumLayer\((\d+)\)/)?.[1],
      coverUrl: genieCoverUrl(row.querySelector('a.cover img')?.getAttribute('src')),
    })
  }
  return songs
}

async function fetchText(path: string): Promise<string> {
  const response = await fetch(path, { credentials: 'include' })
  if (!response.ok) throw new Error(`GENIE_HTTP_${response.status}`)
  return response.text()
}

export function parseGenieDurationSeconds(raw: string | null | undefined): number | undefined {
  const value = clean(raw)
  if (!value) return undefined
  const clock = value.match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/)
  if (!clock) return undefined
  const seconds = Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3])
  return seconds > 0 ? seconds : undefined
}

export function parseGenieSongDetailDuration(html: string): number | undefined {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  for (const li of Array.from(doc.querySelectorAll('.info-data li'))) {
    const label = li.querySelector('img[alt]')?.getAttribute('alt') ?? li.querySelector('.attr')?.textContent
    if (clean(label).includes('재생시간')) {
      const sec = parseGenieDurationSeconds(li.querySelector('.value')?.textContent)
      if (sec !== undefined) return sec
    }
  }
  return undefined
}

/**
 * 선택적(옵트인) 재생시간 보강: 지니 곡 상세 페이지(/detail/songInfo?xgnm=)에서 재생시간(초)을 읽는다.
 * extractAllFromGenie() 기본 추출에서는 rate-limit 보호를 위해 호출하지 않는다.
 */
export async function fetchGenieSongDuration(songId: string): Promise<number | undefined> {
  try {
    const html = await fetchText(`/detail/songInfo?xgnm=${encodeURIComponent(songId)}`)
    return parseGenieSongDetailDuration(html)
  } catch {
    return undefined
  }
}

/** 첫 페이지부터 빈 페이지가 나올 때까지 읽는다. 같은 페이지가 반복되면 멈춘다. */
async function readPages<T>(path: (page: number) => string, parse: (html: string) => T[], id: (item: T) => string, first?: string): Promise<T[]> {
  const all: T[] = []
  const seen = new Set<string>()
  for (let page = 1; page <= MAX_PAGES; page++) {
    const html = page === 1 && first !== undefined ? first : await fetchText(path(page))
    const items = parse(html)
    if (items.length === 0) return all
    const signature = items.map(id).join('|')
    if (seen.has(signature)) return all
    seen.add(signature)
    all.push(...items)
    await sleep(REQUEST_GAP_MS)
  }
  throw new Error('PLAYLIST_TOO_LARGE')
}

async function fetchPlaylistRefs() {
  const first = await fetchText('/myMusic/myMusicPlayList')
  if (!isGenieLoggedIn(first)) throw new Error('NOT_LOGGED_IN')
  return readPages((page) => `/myMusic/myMusicPlayList?pg=${page}`, parseGeniePlaylists, (ref) => ref.seq, first)
}

export async function extractAllFromGenie(read?: PlaylistRead): Promise<ExtractResult> {
  const refs = read?.type === 'songs'
    ? read.playlists.map(({ seq, title, pendingSongs }) => ({ seq, title, songCount: pendingSongs?.expectedCount }))
    : await fetchPlaylistRefs()
  if (refs.length === 0) throw new Error('PLAYLIST_LIST_EMPTY')
  const extractedAt = new Date().toISOString()
  if (read?.type === 'list') {
    return {
      extractedAt,
      playlists: refs.map(({ seq, title, songCount }) => ({
        seq, title, songCount: 0, songs: [], pendingSongs: { expectedCount: songCount }, platform: 'GENIE',
      })),
    }
  }
  const playlists: Playlist[] = []
  for (const ref of refs) {
    let songs: Song[]
    try {
      songs = await readPages((page) => `/myMusic/myfolder?mxnm=${encodeURIComponent(ref.seq)}&pg=${page}`, parseGenieSongs, (song) => song.songId)
      if (ref.songCount !== undefined && songs.length !== ref.songCount) throw new Error('SONG_COUNT_MISMATCH')
    } catch (e) {
      // 고른 목록의 곡을 읽을 때는 읽지 못한 목록만 빼고 돌려준다.
      if (read?.type !== 'songs') throw e
      continue
    }
    playlists.push({ seq: ref.seq, title: ref.title, songCount: songs.length, songs: songs.map((song, index) => ({ ...song, trackNo: index + 1 })), platform: 'GENIE' })
  }
  return { playlists, extractedAt }
}
