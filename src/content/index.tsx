import { checkMelonSession, extractAll } from '../lib/melonClient'
import type {
  CheckMelonSessionResponse,
  ContentRequest,
  ExtractAllResponse,
} from '../lib/types'

chrome.runtime.onMessage.addListener(
  (
    msg: ContentRequest,
    _sender,
    sendResponse: (r: CheckMelonSessionResponse | ExtractAllResponse) => void,
  ) => {
    if (msg?.type === 'CHECK_MELON_SESSION') {
      checkMelonSession(msg.memberKey)
        .then((result) => sendResponse({ ok: true, result }))
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err)
          console.error('[muma] CHECK_MELON_SESSION failed', err)
          sendResponse({ ok: false, error: message })
        })
      return true
    }

    if (msg?.type !== 'EXTRACT_ALL') return
    extractAll(msg.memberKey, msg.read)
      .then((result) => {
          sendResponse({ ok: true, result })
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err)
        // 로그인하지 않은 것은 사용자에게 안내하는 정상 흐름이므로 확장 프로그램 오류로 남기지 않는다.
        if (message !== 'NOT_LOGGED_IN') console.error('[muma] EXTRACT_ALL failed', err)
        sendResponse({ ok: false, error: message })
      })
    return true // 비동기 응답을 위해 채널 유지
  },
)
