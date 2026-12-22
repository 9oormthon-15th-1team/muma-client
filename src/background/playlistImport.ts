import { errorCode, track } from '../lib/analytics'
import { memberKeyFromMlcp } from '../lib/melonClient'
import { needsSongs, pendingPlaylistKey, songKeys, type LoadedSongs } from '../lib/playlistPreview'
import type { ExtractResult, Playlist, PlaylistRead, SourcePlatform } from '../lib/types'
import { extractEachFromMelon, extractFromMelon, openMelonLogin } from '../popup/melonExtraction'
import { extractEachFromGenie, extractFromGenie, openGenieLogin } from './genieExtraction'

const HEARTBEAT_MS = 20_000
// 서비스 워커가 종료되면 함께 사라지므로, 끊긴 가져오기가 진행 중으로 남지 않는다.
let importing = false
let readingSongs = false
// 모든 목록의 곡을 이어서 읽고 있는 가져오기의 extractedAt. 새로 가져오면 바뀌어 하던 읽기가 멈춘다.
let loadingAll: string | undefined

export const isImporting = () => importing
export const isLoadingSongs = () => loadingAll !== undefined

/** 사용자에게 보일 안내와 원인 코드를 함께 담는다 */
class ImportError extends Error {
  constructor(message: string, readonly code: string) { super(message) }
}

async function melonMember() {
  const direct = await chrome.cookies.get({ url: 'https://www.melon.com', name: 'keyCookie' })
  const mlcp = await chrome.cookies.get({ url: 'https://www.melon.com', name: 'MLCP' })
  return direct?.value && /^\d+$/.test(direct.value) ? direct.value : memberKeyFromMlcp(mlcp?.value)
}

async function readMelon(read: PlaylistRead): Promise<ExtractResult> {
  const member = await melonMember()
  const outcome = member ? await extractFromMelon(member, read) : { ok: false as const, code: 'NOT_LOGGED_IN' as const }
  if (outcome.ok) return outcome.result
  if (outcome.code === 'NOT_LOGGED_IN') {
    await openMelonLogin()
    throw new ImportError('멜론 로그인 후 다시 가져오기를 눌러 주세요.', outcome.code)
  }
  throw new ImportError(`목록을 가져오지 못했습니다: ${outcome.code}`, outcome.code)
}

async function readGenie(read: PlaylistRead): Promise<ExtractResult> {
  try {
    return await extractFromGenie(read)
  } catch (e) {
    const code = e instanceof Error ? e.message : String(e)
    if (code === 'NOT_LOGGED_IN') {
      await openGenieLogin()
      throw new ImportError('지니 로그인 후 다시 가져오기를 눌러 주세요.', code)
    }
    // 읽는 중에 탭이 닫히거나 다른 페이지로 이동하면 Chrome이 이 문구로 알린다.
    if (code.includes('message channel closed')) throw new ImportError('지니 탭이 닫혀 가져오지 못했어요. 다시 시도해 주세요.', 'TAB_CLOSED')
    if (code === 'PLAYLIST_LIST_EMPTY') throw new ImportError('지니에 만든 플레이리스트가 없습니다.', code)
    throw new ImportError(`목록을 가져오지 못했습니다: ${code}`, code)
  }
}

function readPlaylists(platform: SourcePlatform, read: PlaylistRead) {
  return platform === 'GENIE' ? readGenie(read) : readMelon(read)
}

export async function loadPlaylistSongs(platform: SourcePlatform, playlists: Playlist[]) {
  if (importing || readingSongs || isLoadingSongs()) throw new Error('곡을 불러오는 중이에요. 잠시 후 다시 시도해 주세요.')
  readingSongs = true
  const heartbeat = setInterval(() => void chrome.storage.local.get('muma_notice_v2'), HEARTBEAT_MS)
  try {
    return (await readPlaylists(platform, { type: 'songs', playlists })).playlists
  } finally {
    clearInterval(heartbeat)
    readingSongs = false
  }
}

/**
 * 가져온 모든 목록의 곡을 이어서 읽는다. 하나 읽을 때마다 저장해 팝업이 바로 보여 주게 한다.
 * 읽다가 워커가 종료됐으면 팝업이 다시 열릴 때 불러 남은 목록부터 이어 간다.
 */
export async function loadAllSongs(): Promise<void> {
  if (importing || readingSongs || isLoadingSongs()) return
  // 저장한 곡은 이어서 읽을 위치를 정할 때만 필요하다.
  const { muma_draft_v2: draft, muma_songs_v2: before }: {
    muma_draft_v2?: { extracted: ExtractResult }
    muma_songs_v2?: LoadedSongs
  } = await chrome.storage.local.get(['muma_draft_v2', 'muma_songs_v2'])
  if (!draft || importing || isLoadingSongs()) return
  const { extractedAt, playlists } = draft.extracted
  const loaded = before?.extractedAt === extractedAt ? [...before.playlists] : []
  const waiting = playlists.filter((p) => needsSongs(p) && !loaded.some(({ seq }) => seq === p.seq))
  if (waiting.length === 0) return
  loadingAll = extractedAt
  const heartbeat = setInterval(() => void chrome.storage.local.get('muma_notice_v2'), HEARTBEAT_MS)
  const save = (done: boolean) => chrome.storage.local.set({ muma_songs_v2: { extractedAt, playlists: loaded, done } satisfies LoadedSongs })
  // 새로 가져왔거나, 곡을 찾기 시작했거나, 로그아웃해 목록이 사라졌으면 더 읽지도 저장하지도 않는다.
  const current = async () => loadingAll === extractedAt &&
    (await chrome.storage.local.get('muma_draft_v2')).muma_draft_v2?.extracted.extractedAt === extractedAt
  const onRead = async (playlist?: Playlist) => {
    if (!(await current())) return false
    if (playlist) {
      loaded.push(playlist)
      await save(false)
    }
    return true
  }
  try {
    await save(false)
    if (waiting[0].platform === 'GENIE') await extractEachFromGenie(waiting, onRead)
    else {
      const member = await melonMember()
      if (member) await extractEachFromMelon(member, waiting, onRead)
    }
  } catch {
    // 읽지 못한 목록은 선택 화면에서 다시 불러올 수 있다.
  } finally {
    clearInterval(heartbeat)
    if (await current()) await save(true)
    if (loadingAll === extractedAt) loadingAll = undefined
  }
}

// 팝업은 언제든 닫힐 수 있으므로 목록 가져오기는 여기서 끝까지 진행하고 결과를 저장소에 남긴다.
export async function importPlaylists(platform: SourcePlatform): Promise<void> {
  if (importing || readingSongs) return
  importing = true
  loadingAll = undefined
  void track('import_started', { platform })
  // 확장 API를 부르면 워커의 유휴 종료 시간이 다시 시작된다.
  const heartbeat = setInterval(() => void chrome.storage.local.get('muma_notice_v2'), HEARTBEAT_MS)
  try {
    // 새로 가져오기 시작하면 지난 작업을 이어서 보여 주지 않는다. 지난 작업은 최근 내역에 남는다.
    await chrome.storage.local.remove(['muma_active_v2', 'muma_notice_v2', 'muma_songs_v2'])
    const extracted = await readPlaylists(platform, { type: 'list' })
    const selected = Object.fromEntries(extracted.playlists.flatMap((playlist) => {
      if (playlist.pendingSongs) {
        return [[pendingPlaylistKey(playlist), playlist.pendingSongs.expectedCount !== 0]]
      }
      return songKeys(playlist).map(({ key }) => [key, true])
    }))
    await chrome.storage.local.set({ muma_draft_v2: { extracted, selected } })
    void track('import_completed', { platform, playlists: extracted.playlists.length })
  } catch (e) {
    void track('import_failed', { platform, code: errorCode(e) })
    await chrome.storage.local.set({ muma_notice_v2: e instanceof Error ? e.message : '목록을 가져오지 못했습니다.' })
  } finally {
    clearInterval(heartbeat)
    importing = false
  }
  // 목록은 먼저 보여 주고, 곡은 펼치지 않아도 이어서 모두 읽는다.
  await loadAllSongs()
}
