import { beforeEach, describe, expect, it, vi } from 'vitest'

type Listener = (message: unknown, sender: unknown, respond: (value: unknown) => void) => unknown

describe('YouTube 계정 연결', () => {
  const saved: Record<string, unknown> = {}
  const openPopup = vi.fn(async () => undefined)
  let listener: Listener

  beforeEach(async () => {
    vi.resetModules()
    openPopup.mockClear()
    for (const key of Object.keys(saved)) delete saved[key]
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.test')
    vi.stubGlobal('chrome', {
      action: { openPopup },
      identity: {
        getRedirectURL: (path: string) => `https://extension.chromiumapp.org/${path}`,
        launchWebAuthFlow: vi.fn(async () => 'https://extension.chromiumapp.org/muma?code=ticket&state=state'),
      },
      runtime: {
        id: 'extension',
        getURL: () => 'chrome-extension://extension/',
        onInstalled: { addListener: vi.fn() },
        onStartup: { addListener: vi.fn() },
        onMessage: { addListener: (value: Listener) => { listener = value } },
      },
      storage: { local: {
        setAccessLevel: vi.fn(async () => undefined),
        get: vi.fn(async (key: string) => ({ [key]: saved[key] })),
        set: vi.fn(async (value: Record<string, unknown>) => Object.assign(saved, value)),
        remove: vi.fn(async (key: string) => { delete saved[key] }),
      } },
    })
    await import('./index')
  })

  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
  const stubFetch = (transfer: () => Response, youtubeConnected = false) => {
    const calls = vi.fn(async (url: string) => {
      if (url.endsWith('/auth/google/start')) return reply({ url: 'https://accounts.google.com', state: 'state' })
      if (url.endsWith('/auth/google/exchange')) return reply({ token: 'new-session' })
      if (url.endsWith('/me')) return reply({ youtubeConnected })
      return transfer()
    })
    vi.stubGlobal('fetch', calls)
    return calls
  }
  const connect = (next?: unknown) => new Promise((respond) => {
    listener({ type: 'MUMA_GOOGLE_AUTH', purpose: 'youtube', next }, { id: 'extension', url: 'chrome-extension://extension/popup.html' }, respond)
  })

  it('팝업이 닫혀도 연결이 끝나면 이전을 접수하고 팝업을 다시 연다', async () => {
    const calls = stubFetch(() => reply({ id: 'job', kind: 'TRANSFER' }))
    await connect({ type: 'transfer', body: { matchId: 'match', selections: [] } })
    expect(calls.mock.calls.map(([url]) => url)).toContain('https://api.example.test/api/v1/transfers')
    expect(saved.muma_session_v2).toBe('new-session')
    expect(saved.muma_active_v2).toEqual({ id: 'job', kind: 'TRANSFER' })
    await vi.waitFor(() => expect(openPopup).toHaveBeenCalledOnce())
  })

  it('이전을 접수하지 못하면 다음에 보여 줄 안내를 남긴다', async () => {
    stubFetch(() => reply({ code: 'ACTIVE_JOB_EXISTS' }, 409))
    expect(await connect({ type: 'transfer', body: {} })).toEqual({ ok: false, error: 'ACTIVE_JOB_EXISTS' })
    expect(saved.muma_notice_v2).toBe('ACTIVE_JOB_EXISTS')
  })

  it('이미 연결되어 있으면 인증 창을 열지 않고 바로 접수한다', async () => {
    const calls = stubFetch(() => reply({ id: 'job', kind: 'TRANSFER' }), true)
    expect(await connect({ type: 'transfer', body: {} })).toMatchObject({ ok: true, job: { id: 'job' } })
    expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
    expect(calls.mock.calls.map(([url]) => url)).not.toContain('https://api.example.test/api/v1/auth/google/start')
  })

  it('인증 창이 실패하면 이유를 남긴다', async () => {
    stubFetch(() => reply({}))
    vi.mocked(chrome.identity.launchWebAuthFlow).mockRejectedValueOnce(new Error('The user did not approve access.'))
    await connect({ type: 'transfer', body: {} })
    expect(saved.muma_notice_v2).toBe('The user did not approve access.')
  })

  describe('다시 로그인하지 않게 하기', () => {
    const purposes = (calls: ReturnType<typeof stubFetch>) => (calls.mock.calls as unknown as [string, { body: string }][])
      .filter(([url]) => url.endsWith('/auth/google/start')).map(([, init]) => JSON.parse(init.body).purpose)

    it('서버에 잠시 닿지 못한 것만으로 인증 창을 열지 않는다', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
      expect(await connect({ type: 'transfer', body: {} })).toMatchObject({ ok: false, error: expect.stringContaining('서버에 연결하지 못했어요') })
      expect(chrome.identity.launchWebAuthFlow).not.toHaveBeenCalled()
    })

    it('YouTube 권한만 없으면 권한만 받고, 로그인이 만료됐으면 로그인까지 한 번에 한다', async () => {
      expect(await (async () => { const calls = stubFetch(() => reply({ id: 'job', kind: 'TRANSFER' })); await connect({ type: 'transfer', body: {} }); return purposes(calls) })()).toEqual(['youtube'])
      const calls = stubFetch(() => reply({ id: 'job', kind: 'TRANSFER' }))
      const answer = calls.getMockImplementation()!
      calls.mockImplementation(async (url) => url.endsWith('/me') ? reply({ code: 'SESSION_EXPIRED' }, 401) : answer(url))
      await connect({ type: 'transfer', body: {} })
      expect(purposes(calls)).toEqual(['login'])
    })

    it('로그인할 때 YouTube 권한이 빠졌으면 로그인은 마치고 이유를 바로 안내한다', async () => {
      stubFetch(() => reply({}))
      vi.mocked(chrome.identity.launchWebAuthFlow).mockResolvedValueOnce('https://extension.chromiumapp.org/muma?code=ticket&state=state&youtube=YOUTUBE_PERMISSION_REQUIRED')
      expect(await connect()).toEqual({ ok: true })
      expect(saved.muma_session_v2).toBe('new-session')
      expect(saved.muma_notice_v2).toBe('YOUTUBE_PERMISSION_REQUIRED')
    })

    it('YouTube 채널이 없는 계정이면 로그인하지 않고 이유를 안내한다', async () => {
      const calls = stubFetch(() => reply({}))
      vi.mocked(chrome.identity.launchWebAuthFlow).mockResolvedValueOnce('https://extension.chromiumapp.org/muma?code=ticket&state=state&youtube=YOUTUBE_CHANNEL_REQUIRED')
      expect(await connect()).toEqual({ ok: false, error: 'YOUTUBE_CHANNEL_REQUIRED' })
      expect(calls.mock.calls.map(([url]) => url)).not.toContain('https://api.example.test/api/v1/auth/google/exchange')
      expect(saved.muma_session_v2).toBeUndefined()
      expect(saved.muma_notice_v2).toBe('YOUTUBE_CHANNEL_REQUIRED')
    })

    it('서버가 연결을 거절하면 그 이유를 남긴다', async () => {
      stubFetch(() => reply({}))
      vi.mocked(chrome.identity.launchWebAuthFlow).mockResolvedValueOnce('https://extension.chromiumapp.org/muma?error=GOOGLE_ACCOUNT_MISMATCH&state=state')
      expect(await connect({ type: 'transfer', body: {} })).toEqual({ ok: false, error: 'GOOGLE_ACCOUNT_MISMATCH' })
    })
  })

  it('한 번의 요청으로 검색을 접수하고 이어서 이전할 작업으로 남긴다', async () => {
    saved.muma_draft_v2 = { selected: {} }
    stubFetch(() => reply({ id: 'match', kind: 'MATCH', status: 'RUNNING' }), true)
    expect(await connect({ type: 'move', body: { tracks: [] } })).toMatchObject({ ok: true, job: { id: 'match' } })
    expect(saved.muma_move_v2).toEqual({ matchId: 'match' })
    expect(saved.muma_draft_v2).toBeUndefined()
  })

  describe('연결 통계', () => {
    const connected = async (redirect: string) => {
      const track = vi.spyOn(await import('../lib/analytics'), 'track').mockResolvedValue(undefined)
      stubFetch(() => reply({}))
      vi.mocked(chrome.identity.launchWebAuthFlow).mockResolvedValueOnce(redirect)
      await connect()
      return track
    }

    it('YouTube를 연결하지 못한 로그인은 이유 코드를 함께 남긴다', async () => {
      expect(await connected('https://extension.chromiumapp.org/muma?code=ticket&state=state&youtube=YOUTUBE_PERMISSION_REQUIRED'))
        .toHaveBeenCalledWith('google_connected', { purpose: 'youtube', youtube: false, code: 'YOUTUBE_PERMISSION_REQUIRED' })
    })

    it('YouTube까지 연결했으면 이유 코드를 남기지 않는다', async () => {
      expect(await connected('https://extension.chromiumapp.org/muma?code=ticket&state=state'))
        .toHaveBeenCalledWith('google_connected', { purpose: 'youtube', youtube: true })
    })
  })

  it('로그인만 할 때는 이전을 접수하지 않는다', async () => {
    const calls = stubFetch(() => reply({}))
    expect(await connect()).toEqual({ ok: true })
    expect(calls).toHaveBeenCalledTimes(2)
  })
})
