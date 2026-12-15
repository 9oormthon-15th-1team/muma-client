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

  it('한 번의 요청으로 검색을 접수하고 이어서 이전할 작업으로 남긴다', async () => {
    saved.muma_draft_v2 = { selected: {} }
    stubFetch(() => reply({ id: 'match', kind: 'MATCH', status: 'RUNNING' }), true)
    expect(await connect({ type: 'move', body: { tracks: [] } })).toMatchObject({ ok: true, job: { id: 'match' } })
    expect(saved.muma_move_v2).toEqual({ matchId: 'match' })
    expect(saved.muma_draft_v2).toBeUndefined()
  })

  it('로그인만 할 때는 이전을 접수하지 않는다', async () => {
    const calls = stubFetch(() => reply({}))
    expect(await connect()).toEqual({ ok: true })
    expect(calls).toHaveBeenCalledTimes(2)
  })
})
