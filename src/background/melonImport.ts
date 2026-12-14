import { memberKeyFromMlcp } from '../lib/melonClient'
import { songKeys } from '../lib/playlistPreview'
import { extractFromMelon, openMelonLogin } from '../popup/melonExtraction'

const HEARTBEAT_MS = 20_000
// 서비스 워커가 종료되면 함께 사라지므로, 끊긴 가져오기가 진행 중으로 남지 않는다.
let importing = false

export const isImporting = () => importing

async function readPlaylists() {
  const direct = await chrome.cookies.get({ url: 'https://www.melon.com', name: 'keyCookie' })
  const mlcp = await chrome.cookies.get({ url: 'https://www.melon.com', name: 'MLCP' })
  const member = direct?.value && /^\d+$/.test(direct.value) ? direct.value : memberKeyFromMlcp(mlcp?.value)
  if (!member) {
    await openMelonLogin()
    throw new Error('멜론 로그인 후 다시 가져오기를 눌러 주세요.')
  }
  const outcome = await extractFromMelon(member)
  if (!outcome.ok) throw new Error(outcome.code === 'NOT_LOGGED_IN' ? '멜론 로그인이 만료되었습니다.' : `목록을 가져오지 못했습니다: ${outcome.code}`)
  return outcome.result
}

// 팝업은 언제든 닫힐 수 있으므로 가져오기는 여기서 끝까지 진행하고 결과를 저장소에 남긴다.
export async function importFromMelon(): Promise<void> {
  if (importing) return
  importing = true
  // 확장 API를 부르면 워커의 유휴 종료 시간이 다시 시작된다.
  const heartbeat = setInterval(() => void chrome.storage.local.get('muma_notice_v2'), HEARTBEAT_MS)
  try {
    // 새로 가져오기 시작하면 지난 작업을 이어서 보여 주지 않는다. 지난 작업은 최근 내역에 남는다.
    await chrome.storage.local.remove(['muma_active_v2', 'muma_notice_v2'])
    const extracted = await readPlaylists()
    const selected = Object.fromEntries(extracted.playlists.flatMap((p) => songKeys(p).map(({ key }) => [key, true])))
    await chrome.storage.local.set({ muma_draft_v2: { extracted, selected } })
  } catch (e) {
    await chrome.storage.local.set({ muma_notice_v2: e instanceof Error ? e.message : '목록을 가져오지 못했습니다.' })
  } finally {
    clearInterval(heartbeat)
    importing = false
  }
}
