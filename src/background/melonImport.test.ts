import { beforeEach, describe, expect, it, vi } from 'vitest'
import { extractFromMelon, openMelonLogin } from '../popup/melonExtraction'
import { importFromMelon, isImporting } from './melonImport'

vi.mock('../popup/melonExtraction', () => ({ extractFromMelon: vi.fn(), openMelonLogin: vi.fn(async () => undefined) }))

describe('멜론 가져오기', () => {
  const song = { songId: '9', trackNo: 1, title: '새 곡', artist: '가수', album: '' }
  const result = { extractedAt: 'new', playlists: [{ seq: '1', title: '새 목록', songCount: 1, songs: [song] }] }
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
    const done = importFromMelon()
    await vi.waitFor(() => expect(extractFromMelon).toHaveBeenCalledOnce())
    expect(saved.muma_active_v2).toBeUndefined()
    expect(isImporting()).toBe(true)
    await importFromMelon()
    expect(extractFromMelon).toHaveBeenCalledOnce()
    finish({ ok: true, result })
    await done
    expect(isImporting()).toBe(false)
    expect(saved.muma_draft_v2).toEqual({ extracted: result, selected: { '1:1:9': true } })
  })

  it('가져오지 못하면 이유를 남기고 진행 상태를 끝낸다', async () => {
    vi.mocked(extractFromMelon).mockResolvedValue({ ok: false, code: 'NOT_LOGGED_IN' })
    await importFromMelon()
    expect(saved.muma_notice_v2).toBe('멜론 로그인이 만료되었습니다.')
    expect(isImporting()).toBe(false)
  })

  it('멜론에 로그인하지 않았으면 로그인 화면을 연다', async () => {
    cookie = null
    await importFromMelon()
    expect(openMelonLogin).toHaveBeenCalledOnce()
    expect(saved.muma_notice_v2).toBe('멜론 로그인 후 다시 가져오기를 눌러 주세요.')
  })
})
