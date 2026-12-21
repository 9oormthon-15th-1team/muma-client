import { extractAllFromGenie } from '../lib/genieClient'
import type { ExtractAllResponse, PlaylistRead } from '../lib/types'

// 지니 페이지에 붙어, 백그라운드가 요청하면 로그인한 사용자의 플레이리스트를 읽어 돌려준다.
chrome.runtime.onMessage.addListener((msg: { type?: string; read?: PlaylistRead }, _sender, sendResponse: (r: ExtractAllResponse) => void) => {
  if (msg?.type !== 'EXTRACT_GENIE') return
  // 로그인하지 않으면 지니가 곧 홈으로 이동시켜 응답할 페이지가 사라지므로, 요청을 보내기 전에 바로 답한다.
  if (!document.querySelector('.wrap_md_playlist')) {
    sendResponse({ ok: false, error: 'NOT_LOGGED_IN' })
    return
  }
  extractAllFromGenie(msg.read)
    .then((result) => sendResponse({ ok: true, result }))
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err)
      // 로그인하지 않은 것은 사용자에게 안내하는 정상 흐름이므로 확장 프로그램 오류로 남기지 않는다.
      if (message !== 'NOT_LOGGED_IN') console.error('[muma] EXTRACT_GENIE failed', err)
      sendResponse({ ok: false, error: message })
    })
  return true // 비동기 응답을 위해 채널 유지
})
