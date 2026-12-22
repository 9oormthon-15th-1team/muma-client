import { beforeEach, describe, expect, it, vi } from 'vitest'
import { extractEachFromMelon, extractFromMelon, openMelonLogin } from '../popup/melonExtraction'
import { importPlaylists, isImporting, isLoadingSongs, loadAllSongs } from './playlistImport'
import { extractEachFromGenie, extractFromGenie, openGenieLogin } from './genieExtraction'

vi.mock('../popup/melonExtraction', () => ({ extractEachFromMelon: vi.fn(), extractFromMelon: vi.fn(), openMelonLogin: vi.fn(async () => undefined) }))
vi.mock('./genieExtraction', () => ({ extractEachFromGenie: vi.fn(), extractFromGenie: vi.fn(), openGenieLogin: vi.fn(async () => undefined) }))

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
        get: vi.fn(async (keys: string | string[]) =>
          Object.fromEntries([keys].flat().map((key) => [key, saved[key]]))),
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

  describe('모든 목록의 곡 이어서 읽기', () => {
    const pending = (seq: string, expectedCount?: number) => ({ seq, title: `목록 ${seq}`, songCount: 0, songs: [], pendingSongs: { expectedCount } })
    const full = (seq: string) => ({ seq, title: `목록 ${seq}`, songCount: 1, songs: [{ songId: '9', trackNo: 1, title: '곡', artist: '가수', album: '' }] })
    const list = { extractedAt: 'new', playlists: [pending('1'), pending('2'), pending('3', 0)] }

    it('목록을 저장한 뒤 곡이 있는 모든 목록을 읽어 하나씩 저장하고, 읽지 못한 목록은 건너뛴다', async () => {
      vi.mocked(extractFromMelon).mockResolvedValue({ ok: true, result: list })
      const steps: unknown[] = []
      vi.mocked(extractEachFromMelon).mockImplementation(async (_member, playlists, onRead) => {
        expect(saved.muma_draft_v2).toBeDefined()
        expect(isLoadingSongs()).toBe(true)
        expect(playlists.map((p) => p.seq)).toEqual(['1', '2'])
        expect(await onRead(full('1'))).toBe(true)
        steps.push(saved.muma_songs_v2)
        expect(await onRead(undefined)).toBe(true)
      })
      await importPlaylists('MELON')
      expect(steps).toEqual([{ extractedAt: 'new', playlists: [full('1')], done: false }])
      expect(saved.muma_songs_v2).toEqual({ extractedAt: 'new', playlists: [full('1')], done: true })
      expect(isLoadingSongs()).toBe(false)
    })

    it('읽다가 끊겼으면 남은 목록만 읽는다', async () => {
      saved = { muma_draft_v2: { extracted: list }, muma_songs_v2: { extractedAt: 'new', playlists: [full('1')], done: false } }
      vi.mocked(extractEachFromMelon).mockImplementation(async (_member, playlists, onRead) => {
        expect(playlists.map((p) => p.seq)).toEqual(['2'])
        await onRead(full('2'))
      })
      await loadAllSongs()
      expect(saved.muma_songs_v2).toEqual({ extractedAt: 'new', playlists: [full('1'), full('2')], done: true })
      expect(vi.mocked(chrome.storage.local.get).mock.calls).toEqual([
        [['muma_draft_v2', 'muma_songs_v2']],
        ['muma_draft_v2'],
        ['muma_draft_v2'],
      ])
    })

    it('가져오기가 바뀌면 이전 목록의 곡으로 새 결과를 덮어쓰지 않는다', async () => {
      saved = { muma_draft_v2: { extracted: list } }
      let keepReading: boolean | undefined
      vi.mocked(extractEachFromMelon).mockImplementation(async (_member, _playlists, onRead) => {
        saved = { muma_draft_v2: { extracted: { ...list, extractedAt: 'newer' } } }
        keepReading = await onRead(full('1'))
      })
      await loadAllSongs()
      expect(keepReading).toBe(false)
      expect(saved.muma_songs_v2).toBeUndefined()
      expect(isLoadingSongs()).toBe(false)
    })

    it('로그아웃하거나 곡을 찾기 시작해 목록이 사라지면 멈추고 아무것도 남기지 않는다', async () => {
      saved = { muma_draft_v2: { extracted: list } }
      vi.mocked(extractEachFromMelon).mockImplementation(async (_member, _playlists, onRead) => {
        for (const key of Object.keys(saved)) delete saved[key]
        expect(await onRead(full('1'))).toBe(false)
      })
      await loadAllSongs()
      expect(saved).toEqual({})
      expect(isLoadingSongs()).toBe(false)
    })

    it('지니 목록은 지니에서 읽는다', async () => {
      saved = { muma_draft_v2: { extracted: { ...list, playlists: [{ ...pending('7', 1), platform: 'GENIE' }] } } }
      await loadAllSongs()
      expect(extractEachFromGenie).toHaveBeenCalledOnce()
      expect(extractEachFromMelon).not.toHaveBeenCalled()
    })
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

    it('읽는 중에 지니 탭이 닫히면 다시 시도하도록 알린다', async () => {
      vi.mocked(extractFromGenie).mockRejectedValue(new Error('A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received'))
      await importPlaylists('GENIE')
      expect(openGenieLogin).not.toHaveBeenCalled()
      expect(saved.muma_notice_v2).toBe('지니 탭이 닫혀 가져오지 못했어요. 다시 시도해 주세요.')
      expect(isImporting()).toBe(false)
    })

    it('플레이리스트가 없으면 그렇다고 알린다', async () => {
      vi.mocked(extractFromGenie).mockRejectedValue(new Error('PLAYLIST_LIST_EMPTY'))
      await importPlaylists('GENIE')
      expect(saved.muma_notice_v2).toBe('지니에 만든 플레이리스트가 없습니다.')
    })
  })
})
