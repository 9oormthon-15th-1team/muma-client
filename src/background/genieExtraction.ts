import type { ExtractAllResponse, ExtractResult, PlaylistRead } from '../lib/types'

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
export async function extractFromGenie(read?: PlaylistRead): Promise<ExtractResult> {
  const tab = await chrome.tabs.create({ url: GENIE_PLAYLIST_URL, active: false })
  if (tab.id == null) throw new Error('TAB_OPEN_FAILED')
  try {
    const response = await requestExtract(tab.id, read)
    if (!response.ok) throw new Error(response.error)
    return response.result
  } finally {
    void chrome.tabs.remove(tab.id).catch(() => {})
  }
}
