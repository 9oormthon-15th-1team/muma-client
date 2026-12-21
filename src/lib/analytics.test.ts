import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAnalytics, errorCode, track, trackOnce, watchAnalytics } from './analytics'
import { recordConsent } from './policy'

describe('사용 통계', () => {
  let saved: Record<string, unknown>
  const request = vi.fn()
  const agree = async () => { await recordConsent(); await enableAnalytics() }
  /** 약관이 바뀌어 예전 버전에만 동의한 상태로 만든다. */
  const outdateConsent = () => { saved.muma_consent_v1 = { version: '2000-01-01', agreedAt: '' } }
  const sent = () => JSON.parse(request.mock.calls[0][1].body)

  beforeEach(() => {
    saved = {}
    request.mockReset().mockResolvedValue(new Response('{}'))
    vi.stubEnv('VITE_AMPLITUDE_API_KEY', 'test-key')
    vi.stubGlobal('fetch', request)
    vi.stubGlobal('chrome', {
      runtime: { getManifest: () => ({ version: '1.2.3' }) },
      storage: { local: {
        get: vi.fn(async (key: string) => (key in saved ? { [key]: saved[key] } : {})),
        set: vi.fn(async (value: object) => { Object.assign(saved, value) }),
        remove: vi.fn(async (key: string) => { delete saved[key] }),
      } },
    })
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  describe('보낼지 정하기', () => {
    it('동의하지 않았으면 보내지 않는다', async () => {
      await track('popup_opened')
      expect(request).not.toHaveBeenCalled()
    })

    it('API 키가 없는 빌드에서는 동의했어도 보내지 않는다', async () => {
      vi.stubEnv('VITE_AMPLITUDE_API_KEY', '')
      await agree()
      await track('popup_opened')
      expect(request).not.toHaveBeenCalled()
    })

    it('바뀐 약관에 다시 동의하기 전에는 보내지 않는다', async () => {
      await agree()
      outdateConsent()
      await track('popup_opened')
      expect(request).not.toHaveBeenCalled()
      await agree()
      await track('popup_opened')
      expect(request).toHaveBeenCalledTimes(1)
    })

    it('다시 동의해도 같은 식별자를 쓴다', async () => {
      await enableAnalytics()
      const before = saved.muma_analytics_v1
      await enableAnalytics()
      expect(saved.muma_analytics_v1).toBe(before)
    })
  })

  describe('보내는 내용', () => {
    it('이벤트와 속성을 보내고 접속 위치는 요청하지 않는다', async () => {
      await agree()
      await track('import_completed', { platform: 'MELON', playlists: 3 })
      expect(request.mock.calls[0][0]).toBe('https://api2.amplitude.com/2/httpapi')
      const [event] = sent().events
      expect(event).toMatchObject({ event_type: 'import_completed', app_version: '1.2.3', event_properties: { platform: 'MELON', playlists: 3 } })
      expect(event).not.toHaveProperty('ip')
      expect(event).not.toHaveProperty('user_id')
    })

    it('보내지 못해도 오류를 내지 않는다', async () => {
      await agree()
      request.mockRejectedValue(new TypeError('Failed to fetch'))
      await expect(track('popup_opened')).resolves.toBeUndefined()
    })
  })

  describe('한 번만 보내기', () => {
    const view = (key: string) => trackOnce(key, 'transfer_result_viewed', { status: 'COMPLETED', added: 1, failed: 0 })

    it('같은 결과는 다시 봐도 한 번만 보낸다', async () => {
      await agree()
      await view('job:COMPLETED')
      await view('job:COMPLETED')
      expect(request).toHaveBeenCalledTimes(1)
    })

    it('상태가 바뀌었거나 다른 작업이면 따로 보낸다', async () => {
      await agree()
      await view('job:CANCELLED')
      await view('job:COMPLETED')
      await view('other:COMPLETED')
      expect(request).toHaveBeenCalledTimes(3)
    })

    it('작업을 구분하는 값은 보내지 않는다', async () => {
      await agree()
      await view('secret-job:COMPLETED')
      expect(request.mock.calls[0][1].body).not.toContain('secret-job')
    })

    it('동의하기 전에 본 결과는 본 것으로 치지 않는다', async () => {
      await view('job:COMPLETED')
      await agree()
      await view('job:COMPLETED')
      expect(request).toHaveBeenCalledTimes(1)
    })
  })

  describe('화면 기록 켜고 끄기', () => {
    const onChange = vi.fn()
    let notify: (changes: object) => void
    const flush = () => new Promise((resolve) => setTimeout(resolve))

    beforeEach(() => {
      onChange.mockReset()
      Object.assign(chrome.storage, { onChanged: { addListener: (listener: typeof notify) => { notify = listener } } })
    })

    it('지금 약관에 동의했으면 바로 켠다', async () => {
      await agree()
      watchAnalytics(onChange)
      await flush()
      expect(onChange).toHaveBeenCalledWith('test-key', expect.any(String))
    })

    it('약관이 바뀌면 다시 동의한 뒤에 켠다', async () => {
      await agree()
      outdateConsent()
      watchAnalytics(onChange)
      await flush()
      expect(onChange).not.toHaveBeenCalled()
      // 식별자는 그대로라 동의 기록만 바뀐다.
      await agree()
      notify({ muma_consent_v1: {} })
      await flush()
      expect(onChange).toHaveBeenCalledWith('test-key', expect.any(String))
    })

    it('로그아웃하면 끈다', async () => {
      await agree()
      watchAnalytics(onChange)
      await flush()
      saved = {}
      notify({ muma_consent_v1: {}, muma_analytics_v1: {} })
      await flush()
      expect(onChange).toHaveBeenLastCalledWith('test-key', undefined)
    })
  })

  describe('오류 코드', () => {
    it.each([
      [new Error('DAILY_SEARCH_LIMIT'), 'DAILY_SEARCH_LIMIT'],
      [Object.assign(new Error('안내문'), { code: 'NOT_LOGGED_IN' }), 'NOT_LOGGED_IN'],
      [new Error('The user did not approve access.'), 'AUTH_WINDOW_CLOSED'],
      [new Error("'비밀 목록' 목록의 곡을 읽지 못했어요."), 'OTHER'],
      [undefined, 'OTHER'],
    ])('%s → %s', (error, code) => {
      expect(errorCode(error)).toBe(code)
    })
  })
})
