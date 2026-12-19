import { memberKeyFromMlcp } from '../lib/melonClient'
import { pendingPlaylistKey, songKeys } from '../lib/playlistPreview'
import type { ExtractResult, Playlist, PlaylistRead, SourcePlatform } from '../lib/types'
import { extractFromMelon, openMelonLogin } from '../popup/melonExtraction'
import { extractFromGenie, openGenieLogin } from './genieExtraction'

const HEARTBEAT_MS = 20_000
// 서비스 워커가 종료되면 함께 사라지므로, 끊긴 가져오기가 진행 중으로 남지 않는다.
let importing = false
let readingSongs = false

export const isImporting = () => importing

async function readMelon(read: PlaylistRead): Promise<ExtractResult> {
  const direct = await chrome.cookies.get({ url: 'https://www.melon.com', name: 'keyCookie' })
  const mlcp = await chrome.cookies.get({ url: 'https://www.melon.com', name: 'MLCP' })
  const member = direct?.value && /^\d+$/.test(direct.value) ? direct.value : memberKeyFromMlcp(mlcp?.value)
  const outcome = member ? await extractFromMelon(member, read) : { ok: false as const, code: 'NOT_LOGGED_IN' as const }
  if (outcome.ok) return outcome.result
  if (outcome.code === 'NOT_LOGGED_IN') {
    await openMelonLogin()
    throw new Error('멜론 로그인 후 다시 가져오기를 눌러 주세요.')
  }
  throw new Error(`목록을 가져오지 못했습니다: ${outcome.code}`)
}

async function readGenie(read: PlaylistRead): Promise<ExtractResult> {
  try {
    return await extractFromGenie(read)
  } catch (e) {
    const code = e instanceof Error ? e.message : String(e)
    if (code === 'NOT_LOGGED_IN') {
      await openGenieLogin()
      throw new Error('지니 로그인 후 다시 가져오기를 눌러 주세요.')
    }
    if (code === 'PLAYLIST_LIST_EMPTY') throw new Error('지니에 만든 플레이리스트가 없습니다.')
    throw new Error(`목록을 가져오지 못했습니다: ${code}`)
  }
}

function readPlaylists(platform: SourcePlatform, read: PlaylistRead) {
  return platform === 'GENIE' ? readGenie(read) : readMelon(read)
}

export async function loadPlaylistSongs(platform: SourcePlatform, playlists: Playlist[]) {
  if (importing || readingSongs) throw new Error('곡을 불러오는 중이에요. 잠시 후 다시 시도해 주세요.')
  readingSongs = true
  const heartbeat = setInterval(() => void chrome.storage.local.get('muma_notice_v2'), HEARTBEAT_MS)
  try {
    return (await readPlaylists(platform, { type: 'songs', playlists })).playlists
  } finally {
    clearInterval(heartbeat)
    readingSongs = false
  }
}

// 팝업은 언제든 닫힐 수 있으므로 목록 가져오기는 여기서 끝까지 진행하고 결과를 저장소에 남긴다.
export async function importPlaylists(platform: SourcePlatform): Promise<void> {
  if (importing || readingSongs) return
  importing = true
  // 확장 API를 부르면 워커의 유휴 종료 시간이 다시 시작된다.
  const heartbeat = setInterval(() => void chrome.storage.local.get('muma_notice_v2'), HEARTBEAT_MS)
  try {
    // 새로 가져오기 시작하면 지난 작업을 이어서 보여 주지 않는다. 지난 작업은 최근 내역에 남는다.
    await chrome.storage.local.remove(['muma_active_v2', 'muma_notice_v2'])
    const extracted = await readPlaylists(platform, { type: 'list' })
    const selected = Object.fromEntries(extracted.playlists.flatMap((playlist) => {
      if (playlist.pendingSongs) {
        return [[pendingPlaylistKey(playlist), playlist.pendingSongs.expectedCount !== 0]]
      }
      return songKeys(playlist).map(({ key }) => [key, true])
    }))
    await chrome.storage.local.set({ muma_draft_v2: { extracted, selected } })
  } catch (e) {
    await chrome.storage.local.set({ muma_notice_v2: e instanceof Error ? e.message : '목록을 가져오지 못했습니다.' })
  } finally {
    clearInterval(heartbeat)
    importing = false
  }
}
