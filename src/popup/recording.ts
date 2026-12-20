import * as amplitude from '@amplitude/analytics-browser'
import { sessionReplayPlugin } from '@amplitude/plugin-session-replay-browser'

let started = false

/** 팝업의 클릭과 화면을 기록한다. 곡명과 플레이리스트 이름이 담기지 않도록 글자는 모두 가린다. */
export function startRecording(apiKey: string, deviceId: string) {
  if (started) {
    amplitude.setDeviceId(deviceId)
    amplitude.setOptOut(false)
    return
  }
  started = true
  amplitude.add(sessionReplayPlugin({
    sampleRate: 1,
    // 확장의 보안 정책이 blob 워커를 막는다.
    useWebWorker: false,
    // Amplitude 프로젝트의 Session Replay 설정이 이 값보다 우선한다. 그쪽에서 가림 수준을 낮추지 않는다.
    privacyConfig: { defaultMaskLevel: 'conservative', maskAttributes: ['aria-label', 'title', 'alt', 'href'] },
  }))
  // 결과 화면의 링크에는 사용자의 YouTube 재생목록 ID가 들어 있다. 글자 가림 설정은 이 속성에 적용되지 않아 직접 지운다.
  amplitude.add({
    name: 'remove-link-address',
    type: 'enrichment',
    execute: async (event) => {
      if (event.event_properties) delete (event.event_properties as Record<string, unknown>)['[Amplitude] Element Href']
      return event
    },
  })
  amplitude.init(apiKey, {
    deviceId,
    optOut: false,
    // 확장 페이지에서는 쿠키를 쓸 수 없다.
    identityStorage: 'localStorage',
    trackingOptions: { ipAddress: false },
    enableDiagnostics: false,
    // 네트워크 요청은 주소에 작업 ID가 있어 수집하지 않는다.
    autocapture: {
      sessions: true,
      pageViews: true,
      elementInteractions: true,
      frustrationInteractions: true,
      attribution: false,
      fileDownloads: false,
      formInteractions: false,
    },
  })
}

export function stopRecording() {
  if (!started) return
  amplitude.setOptOut(true)
  for (const key of Object.keys(localStorage)) if (key.startsWith('AMP_')) localStorage.removeItem(key)
}
