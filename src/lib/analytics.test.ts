import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAnalytics, errorCode, track } from './analytics'

describe('사용 통계', () => {
  let saved: Record<string, unknown>
  const request = vi.fn()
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
      await enableAnalytics()
      await track('popup_opened')
      expect(request).not.toHaveBeenCalled()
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
      await enableAnalytics()
      await track('import_completed', { platform: 'MELON', playlists: 3 })
      expect(request.mock.calls[0][0]).toBe('https://api2.amplitude.com/2/httpapi')
      const [event] = sent().events
      expect(event).toMatchObject({ event_type: 'import_completed', app_version: '1.2.3', event_properties: { platform: 'MELON', playlists: 3 } })
      expect(event).not.toHaveProperty('ip')
      expect(event).not.toHaveProperty('user_id')
    })

    it('보내지 못해도 오류를 내지 않는다', async () => {
      await enableAnalytics()
      request.mockRejectedValue(new TypeError('Failed to fetch'))
      await expect(track('popup_opened')).resolves.toBeUndefined()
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
