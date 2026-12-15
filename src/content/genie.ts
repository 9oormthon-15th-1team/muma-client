import { extractAllFromGenie } from '../lib/genieClient'
import type { ExtractAllResponse } from '../lib/types'

// 지니 페이지에 붙어, 백그라운드가 요청하면 로그인한 사용자의 플레이리스트를 읽어 돌려준다.
chrome.runtime.onMessage.addListener((msg: { type?: string }, _sender, sendResponse: (r: ExtractAllResponse) => void) => {
  if (msg?.type !== 'EXTRACT_GENIE') return
  extractAllFromGenie()
    .then((result) => sendResponse({ ok: true, result }))
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err)
      console.error('[muma] EXTRACT_GENIE failed', err)
      sendResponse({ ok: false, error: message })
    })
  return true // 비동기 응답을 위해 채널 유지
})
