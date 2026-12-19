import { beforeEach, describe, expect, it, vi } from 'vitest'
import { extractFromMelon, openMelonLogin } from '../popup/melonExtraction'
import { importPlaylists, isImporting } from './playlistImport'
import { extractFromGenie, openGenieLogin } from './genieExtraction'

vi.mock('../popup/melonExtraction', () => ({ extractFromMelon: vi.fn(), openMelonLogin: vi.fn(async () => undefined) }))
vi.mock('./genieExtraction', () => ({ extractFromGenie: vi.fn(), openGenieLogin: vi.fn(async () => undefined) }))

describe('플레이리스트 가져오기', () => {
  const result = { extractedAt: 'new', playlists: [{ seq: '1', title: '새 목록', songCount: 0, songs: [], pendingSongs: {} }] }
  let saved: Record<string, unknown>
  let cookie: { value: string } | null

  beforeEach(() => {
    vi.clearAllMocks()
    saved = { muma_active_v2: { id: 'old', kind: 'TRANSFER' } }
    cookie = { value: '1234' }
    vi.stubGlobal('chrome', {
      cookies: { get: vi.fn(async ({ name }: { name: string }) => name === 'keyCookie' ? cookie : null) },
      storage: { local: {
        get: vi.fn(async () => saved),
        set: vi.fn(async (value: object) => { Object.assign(saved, value) }),
        remove: vi.fn(async (keys: string[]) => { for (const key of keys) delete saved[key] }),
      } },
    })
  })

  it('가져오는 동안 지난 작업을 이어 보기에서 내리고 진행 중임을 알린다', async () => {
    let finish!: (value: Awaited<ReturnType<typeof extractFromMelon>>) => void
    vi.mocked(extractFromMelon).mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const done = importPlaylists('MELON')
    await vi.waitFor(() => expect(extractFromMelon).toHaveBeenCalledOnce())
    expect(saved.muma_active_v2).toBeUndefined()
    expect(isImporting()).toBe(true)
    await importPlaylists('MELON')
    expect(vi.mocked(extractFromMelon).mock.calls).toEqual([['1234', { type: 'list' }]])
    finish({ ok: true, result })
    await done
    expect(isImporting()).toBe(false)
    expect(saved.muma_draft_v2).toEqual({ extracted: result, selected: { 'playlist:1': true } })
  })

  it('가져오지 못하면 이유를 남기고 진행 상태를 끝낸다', async () => {
    vi.mocked(extractFromMelon).mockResolvedValue({ ok: false, code: 'PAGE_LOAD_FAILED' })
    await importPlaylists('MELON')
    expect(openMelonLogin).not.toHaveBeenCalled()
    expect(saved.muma_notice_v2).toBe('목록을 가져오지 못했습니다: PAGE_LOAD_FAILED')
    expect(isImporting()).toBe(false)
  })

  it('쿠키는 있지만 멜론 로그인이 만료됐으면 로그인 화면을 연다', async () => {
    vi.mocked(extractFromMelon).mockResolvedValue({ ok: false, code: 'NOT_LOGGED_IN' })
    await importPlaylists('MELON')
    expect(openMelonLogin).toHaveBeenCalledOnce()
    expect(saved.muma_notice_v2).toBe('멜론 로그인 후 다시 가져오기를 눌러 주세요.')
    expect(isImporting()).toBe(false)
  })

  it('멜론에 로그인하지 않았으면 로그인 화면을 연다', async () => {
    cookie = null
    await importPlaylists('MELON')
    expect(openMelonLogin).toHaveBeenCalledOnce()
    expect(saved.muma_notice_v2).toBe('멜론 로그인 후 다시 가져오기를 눌러 주세요.')
  })

  describe('지니', () => {
    const genie = { ...result, playlists: [{ ...result.playlists[0], seq: '56590944', platform: 'GENIE' as const }] }

    it('지니 목록은 서비스를 붙인 키로 모두 선택해 둔다', async () => {
      vi.mocked(extractFromGenie).mockResolvedValue(genie)
      await importPlaylists('GENIE')
      expect(extractFromMelon).not.toHaveBeenCalled()
      expect(vi.mocked(extractFromGenie).mock.calls).toEqual([[{ type: 'list' }]])
      expect(saved.muma_draft_v2).toEqual({ extracted: genie, selected: { 'playlist:GENIE:56590944': true } })
    })

    it('지니에 로그인하지 않았으면 지니를 열고 다시 시도하도록 알린다', async () => {
      vi.mocked(extractFromGenie).mockRejectedValue(new Error('NOT_LOGGED_IN'))
      await importPlaylists('GENIE')
      expect(openGenieLogin).toHaveBeenCalledOnce()
      expect(saved.muma_notice_v2).toBe('지니 로그인 후 다시 가져오기를 눌러 주세요.')
      expect(isImporting()).toBe(false)
    })

    it('플레이리스트가 없으면 그렇다고 알린다', async () => {
      vi.mocked(extractFromGenie).mockRejectedValue(new Error('PLAYLIST_LIST_EMPTY'))
      await importPlaylists('GENIE')
      expect(saved.muma_notice_v2).toBe('지니에 만든 플레이리스트가 없습니다.')
    })
  })
})
