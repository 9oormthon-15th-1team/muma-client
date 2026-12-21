import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Listener = (message: object, sender: unknown, respond: (response: unknown) => void) => unknown

describe('콘텐츠 스크립트의 가져오기 실패 처리', () => {
  let listener: Listener
  const request = (message: object) => new Promise((resolve) => { listener(message, undefined, resolve) })
  const respondWith = (status: number, html = '') => vi.mocked(fetch).mockResolvedValue({ ok: status === 200, status, url: 'https://www.melon.com/', text: async () => html } as Response)

  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal('fetch', vi.fn())
    vi.stubGlobal('chrome', { runtime: { onMessage: { addListener: (added: Listener) => { listener = added } } } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  describe('멜론', () => {
    const read = { type: 'EXTRACT_ALL', memberKey: '123', read: { type: 'list' } }

    it('로그인 사이트로 이동한 탭에서는 목록을 요청하지 않고 로그인이 필요하다고 답한다', async () => {
      vi.stubGlobal('location', { hostname: 'accounts.melon.com', pathname: '/logout/logout', search: '' })
      respondWith(404)
      await import('./index')
      expect(await request(read)).toEqual({ ok: false, error: 'NOT_LOGGED_IN' })
      expect(fetch).not.toHaveBeenCalled()
      expect(console.error).not.toHaveBeenCalled()
    })

    it('로그인과 관계없는 실패는 오류로 남긴다', async () => {
      vi.stubGlobal('location', { hostname: 'www.melon.com', pathname: '/', search: '' })
      respondWith(500)
      await import('./index')
      expect(await request(read)).toEqual({ ok: false, error: '멜론 요청 실패 (HTTP 500)' })
      expect(console.error).toHaveBeenCalledOnce()
    })
  })

  describe('지니', () => {
    const read = { type: 'EXTRACT_GENIE', read: { type: 'list' } }

    afterEach(() => { document.body.innerHTML = '' })

    it('로그인하지 않은 탭은 곧 홈으로 이동하므로 목록을 요청하지 않고 로그인이 필요하다고 바로 답한다', async () => {
      await import('./genie')
      const respond = vi.fn()
      listener(read, undefined, respond)
      expect(respond.mock.calls).toEqual([[{ ok: false, error: 'NOT_LOGGED_IN' }]])
      expect(fetch).not.toHaveBeenCalled()
      expect(console.error).not.toHaveBeenCalled()
    })

    it('로그인과 관계없는 실패는 오류로 남긴다', async () => {
      document.body.innerHTML = '<div class="wrap_md_playlist"></div>'
      respondWith(503)
      await import('./genie')
      expect(await request(read)).toEqual({ ok: false, error: 'GENIE_HTTP_503' })
      expect(console.error).toHaveBeenCalledOnce()
    })
  })
})
