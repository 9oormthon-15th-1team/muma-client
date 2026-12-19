import type { ExtractAllResponse, ExtractResult, Playlist, PlaylistRead } from '../lib/types'

// 지니 데이터는 지니 도메인(콘텐츠 스크립트)에서만 로그인 쿠키로 읽을 수 있으므로,
// 백그라운드 탭을 열어 읽고 탭을 닫는다.

const GENIE_PLAYLIST_URL = 'https://www.genie.co.kr/myMusic/myMusicPlayList'
// 지니는 따로 로그인 페이지가 없고, 홈 화면의 로그인 창을 쓴다.
const GENIE_HOME_URL = 'https://www.genie.co.kr/'
const CONTENT_NOT_READY = 'Receiving end does not exist'
const RETRY_DELAY_MS = 400
const MAX_ATTEMPTS = 25 // 약 10초

export async function openGenieLogin(): Promise<void> {
  await chrome.tabs.create({ url: GENIE_HOME_URL })
}

// 새 탭은 document_idle 시점에 콘텐츠 스크립트가 붙으므로, 붙을 때까지 다시 요청한다.
async function requestExtract(tabId: number, read?: PlaylistRead): Promise<ExtractAllResponse> {
  for (let attempt = 0; ; attempt++) {
    try {
      return (await chrome.tabs.sendMessage(tabId, { type: 'EXTRACT_GENIE', read })) as ExtractAllResponse
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      if (!message.includes(CONTENT_NOT_READY) || attempt >= MAX_ATTEMPTS) throw e
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS))
    }
  }
}

/** 실패하면 오류 코드(NOT_LOGGED_IN, PLAYLIST_LIST_EMPTY 등)를 담아 throw한다. */
export function extractFromGenie(read?: PlaylistRead): Promise<ExtractResult> {
  return inGenieTab((extract) => extract(read))
}

/** 탭 하나에서 목록을 하나씩 읽어 그때마다 알린다. 읽지 못한 목록은 건너뛰며, onRead가 false를 돌려주면 멈춘다. */
export async function extractEachFromGenie(playlists: Playlist[], onRead: (loaded?: Playlist) => Promise<boolean>): Promise<void> {
  await inGenieTab(async (extract) => {
    for (const playlist of playlists) {
      const loaded = await extract({ type: 'songs', playlists: [playlist] }).then((r) => r.playlists[0], () => undefined)
      if (!(await onRead(loaded))) break
    }
  })
}

async function inGenieTab<T>(work: (extract: (read?: PlaylistRead) => Promise<ExtractResult>) => Promise<T>): Promise<T> {
  const tab = await chrome.tabs.create({ url: GENIE_PLAYLIST_URL, active: false })
  const id = tab.id
  if (id == null) throw new Error('TAB_OPEN_FAILED')
  try {
    return await work(async (read) => {
      const response = await requestExtract(id, read)
      if (!response.ok) throw new Error(response.error)
      return response.result
    })
  } finally {
    void chrome.tabs.remove(id).catch(() => {})
  }
}
