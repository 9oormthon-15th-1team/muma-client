// Amplitude로 보내는 사용 통계. 약관과 처리방침에 동의한 뒤에만 보낸다.
// 단계별 이벤트는 HTTP API로 보낸다. 팝업이 닫힌 뒤에도 서비스 워커가 보내야 하는데 SDK는 거기서 돌지 않는다.
// 팝업의 클릭과 화면 기록은 popup/recording.ts의 SDK가 맡는다.
import { CONSENT_KEY, hasConsented } from './policy'

const ENDPOINT = 'https://api2.amplitude.com/2/httpapi'
const STORAGE_KEY = 'muma_analytics_v1'
// 이미 보낸 결과 화면. 작업 ID가 들어 있으므로 기기에만 두고 보내지 않는다.
const VIEWED_KEY = 'muma_viewed_v1'

/**
 * 보내는 이벤트와 속성. 개인정보처리방침의 '사용 통계' 항목과 같아야 한다.
 * 곡명, 플레이리스트 이름, 계정 정보, 작업 ID는 넣지 않는다.
 */
interface Events {
  popup_opened: undefined
  google_connected: { purpose: string; youtube: boolean; code?: string }
  google_connect_failed: { purpose: string; code: string }
  import_started: { platform: string }
  import_completed: { platform: string; playlists: number }
  import_failed: { platform: string; code: string }
  search_started: { platform: string; playlists: number; tracks: number }
  search_rejected: { code: string }
  review_viewed: { status: string; tracks: number; found: number }
  transfer_started: { tracks: number; skipped: number; reviewed: number }
  transfer_rejected: { code: string }
  transfer_result_viewed: { status: string; added: number; failed: number }
}

const savedDeviceId = async (): Promise<string | undefined> =>
  (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY]?.deviceId

/** 보내도 되는 식별자. 약관이 바뀌었으면 식별자가 남아 있어도 다시 동의할 때까지 보내지 않는다. */
const activeDeviceId = async (): Promise<string | undefined> =>
  (await hasConsented()) ? savedDeviceId() : undefined

/** 약관에 동의하면 계정과 관계없는 무작위 식별자를 만든다. 로그아웃하거나 계정을 삭제하면 저장소와 함께 지워진다. */
export async function enableAnalytics(): Promise<void> {
  if (await savedDeviceId()) return
  await chrome.storage.local.set({ [STORAGE_KEY]: { deviceId: crypto.randomUUID() } })
}

/** 동의했으면 식별자를, 로그아웃하면 undefined를 알린다. 키가 없는 빌드에서는 부르지 않는다. */
export function watchAnalytics(onChange: (apiKey: string, deviceId: string | undefined) => void): void {
  const apiKey = import.meta.env.VITE_AMPLITUDE_API_KEY
  if (!apiKey) return
  void activeDeviceId().then((deviceId) => { if (deviceId) onChange(apiKey, deviceId) })
  chrome.storage.onChanged.addListener((changes) => {
    // 다시 동의하면 식별자는 그대로고 동의 기록만 바뀐다.
    if (changes[STORAGE_KEY] || changes[CONSENT_KEY]) void activeDeviceId().then((deviceId) => onChange(apiKey, deviceId))
  })
}

const KNOWN_MESSAGES: Record<string, string> = {
  'The user did not approve access.': 'AUTH_WINDOW_CLOSED',
  'Failed to fetch': 'NETWORK_ERROR',
}

/** 오류 안내문에는 플레이리스트 이름이 섞일 수 있으므로, 정해진 모양의 코드만 보낸다. */
export function errorCode(error: unknown): string {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown }
  const value = typeof code === 'string' ? code : String(message ?? '')
  return KNOWN_MESSAGES[value] ?? (/^[A-Z][A-Z0-9_]{1,59}$/.test(value) ? value : 'OTHER')
}

/** 기다리지 않고 부른다. 통계를 보내지 못해도 원래 기능은 그대로 동작해야 한다. */
export async function track<Name extends keyof Events>(
  name: Name,
  ...[properties]: Events[Name] extends undefined ? [] : [Events[Name]]
): Promise<void> {
  const apiKey = import.meta.env.VITE_AMPLITUDE_API_KEY
  if (!apiKey) return
  const time = Date.now()
  try {
    const deviceId = await activeDeviceId()
    if (!deviceId) return
    await fetch(ENDPOINT, {
      method: 'POST',
      // 인증 창이 열려 팝업이 닫혀도 전송을 마친다.
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      // ip를 넣지 않으면 Amplitude가 접속 위치를 기록하지 않는다.
      body: JSON.stringify({
        api_key: apiKey,
        events: [{
          event_type: name,
          device_id: deviceId,
          time,
          insert_id: crypto.randomUUID(),
          app_version: chrome.runtime.getManifest().version,
          event_properties: properties ?? {},
        }],
      }),
    })
  } catch {
    // 연결이 끊겼거나 차단됐으면 버린다.
  }
}

/** 화면을 다시 열어도 key마다 한 번만 보낸다. 보낼 수 없을 때 본 것은 기억하지 않는다. */
export async function trackOnce<Name extends keyof Events>(
  key: string,
  name: Name,
  ...properties: Events[Name] extends undefined ? [] : [Events[Name]]
): Promise<void> {
  if (!import.meta.env.VITE_AMPLITUDE_API_KEY || !(await activeDeviceId())) return
  const viewed: string[] = (await chrome.storage.local.get(VIEWED_KEY))[VIEWED_KEY] ?? []
  if (viewed.includes(key)) return
  await chrome.storage.local.set({ [VIEWED_KEY]: [...viewed, key] })
  await track(name, ...properties)
}
