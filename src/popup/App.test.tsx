import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { api, createJob } from '../service/client'
import { hasConsented, recordConsent } from '../lib/policy'
vi.mock('../service/client', async original => ({ ...await original<typeof import('../service/client')>(), api: vi.fn(), createJob: vi.fn(), recoverPending: vi.fn(async () => undefined) }))
// 동의 화면은 따로 확인하고, 다른 시험은 이미 동의한 사용자로 본다.
vi.mock('../lib/policy', async original => ({ ...await original<typeof import('../lib/policy')>(), hasConsented: vi.fn(async () => true), recordConsent: vi.fn(async () => undefined) }))
const onChanged = { addListener: vi.fn(), removeListener: vi.fn() }
let root: Root
let element: HTMLDivElement
beforeEach(() => {
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
 vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn(async () => ({ importing: false })) }, storage: { onChanged, local: { get: vi.fn(async () => ({ muma_active_v2: { id: 'job', kind: 'TRANSFER' } })) } } })
 element = document.createElement('div'); document.body.append(element); root = createRoot(element)
})
afterEach(async () => { await act(async () => root.unmount()); element.remove(); vi.unstubAllGlobals() })
it('renders actual additions rather than the number selected', async () => {
 vi.mocked(api).mockImplementation(async path => {
  if (path === '/me') return { id: 'user' } as never
  return { id: 'job', kind: 'TRANSFER', status: 'PARTIAL', data: {
   items: [ { source: { playlistId: '1', position: 1, melonSongId: '1', title: '첫 곡', artists: '가수' }, state: 'ADDED' }, { source: { playlistId: '1', position: 2, melonSongId: '2', title: '다음 곡', artists: '가수' }, state: 'FAILED' } ], targets: [],
  } } as never
 })
 await act(async () => { root.render(<App />) })
 expect(element.textContent).toContain('실제 추가 1곡')
 expect(element.textContent).toContain('실패 1곡')
 expect(element.textContent).toContain('일부 실패')
})

const button = (text: string) => [...element.querySelectorAll('button')].find(b => b.textContent?.includes(text))!
const click = (text: string) => act(async () => button(text).click())

describe('검색이 끝난 작업', () => {
 const source = (position: number, title: string) => ({ playlistId: '1', playlistTitle: '목록', position, songId: String(position), platform: 'MELON', title, artists: '가수', album: '' })
 const job = { id: 'job', kind: 'MATCH', status: 'COMPLETED', data: { targets: [], items: [
  { source: source(1, '자동 곡'), state: 'AUTO_SELECTED', videoId: 'a', candidates: [{ videoId: 'a', title: '자동 곡', artists: [] }] },
  { source: source(2, '비슷한 곡'), state: 'REVIEW_REQUIRED', videoId: 'b', candidates: [{ videoId: 'c', title: '다른 곡', artists: [] }, { videoId: 'b', title: '비슷한 곡', artists: [] }] },
  { source: source(3, '없는 곡'), state: 'NOT_FOUND', candidates: [] },
  // 서버가 맞는 곡을 고르지 못해 후보만 있는 곡
  { source: source(4, '못 찾은 곡'), state: 'REVIEW_REQUIRED', candidates: [{ videoId: 'd', title: '엉뚱한 곡', artists: [] }] },
 ] } }
 const sendMessage = vi.fn(async (message: { type: string }) => message.type === 'MUMA_GOOGLE_AUTH' ? { ok: true, job } : { importing: false })
 const open = async (saved: object) => {
  sendMessage.mockClear()
  vi.stubGlobal('chrome', { runtime: { sendMessage }, storage: { onChanged, local: { set: vi.fn(async () => undefined), get: vi.fn(async () => ({ muma_active_v2: { id: 'job', kind: 'MATCH' }, ...saved })) } } })
  vi.mocked(api).mockImplementation(async path => (path === '/me' ? { id: 'user' } : job) as never)
  await act(async () => { root.render(<App />) })
 }
 it('이전을 이어서 접수하는 동안에는 버튼 없이 진행 화면을 보여 준다', async () => {
  await open({ muma_move_v2: { matchId: 'job' } })
  expect(element.textContent).toContain('YouTube Music에서 찾는 중이에요')
  expect(button('YouTube Music으로 옮기기')).toBeUndefined()
 })
 it('확인이 필요한 곡을 먼저 묻고, 남은 곡은 서버가 추천한 후보로 고를 수 있다', async () => {
  await open({})
  expect(element.textContent).toContain('3곡의 후보를 골라주세요')
  await click('남은 3곡 추천 후보로 선택')
  await click('YouTube Music으로 옮기기')
  expect(sendMessage).toHaveBeenLastCalledWith({ type: 'MUMA_GOOGLE_AUTH', purpose: 'youtube', next: { type: 'transfer', body: { matchId: 'job', selections: [
   { key: '1:1:1', videoId: 'a', skip: false, reviewed: false }, { key: '1:2:2', videoId: 'b', skip: false, reviewed: false }, { key: '1:3:3', videoId: null, skip: true, reviewed: false },
   // 서버가 추천하지 않은 곡은 엉뚱한 첫 후보를 옮기지 않고 건너뛴다.
   { key: '1:4:4', videoId: null, skip: true, reviewed: false },
  ] } } })
 })
 it('사용자가 직접 고른 후보는 확인한 곡으로 보낸다', async () => {
  await open({})
  await click('다른 곡')
  await click('남은 2곡 추천 후보로 선택')
  await click('YouTube Music으로 옮기기')
  const body = (sendMessage.mock.lastCall![0] as unknown as { next: { body: { selections: unknown[] } } }).next.body
  expect(body.selections[1]).toEqual({ key: '1:2:2', videoId: 'c', skip: false, reviewed: true })
 })
})

describe('곡 찾기 방식', () => {
 const song = { songId: '9', trackNo: 1, title: '새 곡', artist: '가수', album: '' }
 const extracted = { extractedAt: '', playlists: [{ seq: '7', title: '지니 목록', songCount: 1, songs: [song], platform: 'GENIE' }] }
 const track = { playlistId: '7', playlistTitle: '지니 목록', position: 1, songId: '9', platform: 'GENIE', title: '새 곡', artists: '가수', album: '' }
 const open = async (autoConfirm: boolean) => {
  const sendMessage = vi.fn(async () => ({ importing: false, ok: true }))
  const set = vi.fn(async () => undefined)
  vi.stubGlobal('chrome', { runtime: { sendMessage }, storage: { onChanged, local: { set, remove: vi.fn(async () => undefined), get: vi.fn(async () => ({ muma_auto_confirm_v2: autoConfirm, muma_draft_v2: { extracted, selected: { 'GENIE:7:1:9': true } } })) } } })
  vi.mocked(api).mockResolvedValue({ id: 'user' } as never)
  vi.mocked(createJob).mockResolvedValue({ id: 'match', kind: 'MATCH', status: 'QUEUED', createdAt: '', data: { items: [], targets: [] } })
  await act(async () => { root.render(<App />) })
  return { sendMessage, set }
 }
 it('기본으로는 곡을 찾기만 하고 확인 화면으로 넘어간다', async () => {
  await open(false)
  expect(element.querySelector('[role="checkbox"]')?.getAttribute('aria-checked')).toBe('false')
  await click('곡 찾기')
  expect(createJob).toHaveBeenCalledWith('/matches', { tracks: [track] })
 })
 it('AI 추천으로 확정을 켜면 찾은 뒤 바로 옮기고, 그 설정을 기억한다', async () => {
  const { sendMessage, set } = await open(false)
  await act(async () => element.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click())
  expect(set).toHaveBeenCalledWith({ muma_auto_confirm_v2: true })
  await click('YouTube Music으로 옮기기')
  expect(sendMessage).toHaveBeenLastCalledWith({ type: 'MUMA_GOOGLE_AUTH', purpose: 'youtube', next: { type: 'move', body: { tracks: [track] } } })
 })
 it('durationSeconds가 있는 곡은 /matches 요청에 포함하고 없으면 생략한다', async () => {
  const timedSong = { songId: '10', trackNo: 1, title: '길이곡', artist: '가수', album: '앨범', durationSeconds: 215 }
  const timedExtracted = { extractedAt: '', playlists: [{ seq: '1', title: '목록', songCount: 1, songs: [timedSong] }] }
  vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn(async () => ({ importing: false })) }, storage: { onChanged, local: { set: vi.fn(async () => undefined), remove: vi.fn(async () => undefined), get: vi.fn(async () => ({ muma_draft_v2: { extracted: timedExtracted, selected: { '1:1:10': true } } })) } } })
  vi.mocked(api).mockResolvedValue({ id: 'user' } as never)
  vi.mocked(createJob).mockResolvedValue({ id: 'match', kind: 'MATCH', status: 'QUEUED', createdAt: '', data: { items: [], targets: [] } })
  await act(async () => { root.render(<App />) })
  await click('곡 찾기')
  expect(createJob).toHaveBeenCalledWith('/matches', {
   tracks: [{ playlistId: '1', playlistTitle: '목록', position: 1, songId: '10', platform: 'MELON', title: '길이곡', artists: '가수', album: '앨범', durationSeconds: 215 }],
  })
 })
})

describe('곡 선택', () => {
 it('한 목록에 중복된 곡을 해제하면 모든 위치를 함께 해제한다', async () => {
  const set = vi.fn(async () => undefined)
  const song = { songId: '9', trackNo: 1, title: '중복 곡', artist: '가수', album: '' }
  const extracted = { extractedAt: '', playlists: [{ seq: '1', title: '목록', songCount: 2, songs: [song, { ...song, trackNo: 2 }] }] }
  vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn(async () => ({ importing: false })) }, storage: { onChanged, local: { set, get: vi.fn(async () => ({ muma_draft_v2: { extracted, selected: { '1:1:9': true, '1:2:9': true } } })) } } })
  vi.mocked(api).mockResolvedValue({ id: 'user' } as never)
  await act(async () => { root.render(<App />) })
  expect(element.textContent).toContain('2곡 선택됨')
  await act(async () => element.querySelector<HTMLImageElement>('img[src*="chevron-down"]')!.closest('button')!.click())
  expect(element.querySelector('img[src*="chevron-up"]')).not.toBeNull()
  await click('중복 곡')
  expect(set).toHaveBeenLastCalledWith({ muma_draft_v2: { extracted, selected: { '1:1:9': false, '1:2:9': false } } })
 })
})

describe('곡을 나중에 가져오기', () => {
 const pending = { seq: '1', title: '첫 목록', songCount: 0, songs: [], pendingSongs: {} }
 const other = { ...pending, seq: '2', title: '다른 목록' }
 const song = { songId: '9', trackNo: 1, title: '첫 곡', artist: '가수', album: '' }
 const loaded = { seq: pending.seq, title: pending.title, songCount: 1, songs: [song] }

 type Response = { ok: true; playlists: typeof loaded[] } | { ok: false; error: string }

 function stubDraft(response: Response = { ok: true, playlists: [loaded] }, autoConfirm = false) {
  const extracted = { extractedAt: 'new', playlists: [pending, other] }
  const saved = { muma_auto_confirm_v2: autoConfirm, muma_draft_v2: { extracted, selected: { 'playlist:1': true, 'playlist:2': false } } }
  const sendMessage = vi.fn(async ({ type }: { type: string }) => {
   if (type === 'MUMA_PLAYLIST_SONGS') return response
   if (type === 'MUMA_GOOGLE_AUTH') return { ok: true }
   return { importing: false }
  })
  const set = vi.fn(async (value: object) => { Object.assign(saved, value) })
  vi.stubGlobal('chrome', {
   runtime: { sendMessage },
   storage: { onChanged, local: { get: vi.fn(async () => saved), set, remove: vi.fn(async () => undefined) } },
  })
  vi.mocked(api).mockResolvedValue({ id: 'user' } as never)
  vi.mocked(createJob).mockReset().mockResolvedValue({ id: 'match', kind: 'MATCH', status: 'QUEUED', createdAt: '', data: { items: [], targets: [] } })
  return { sendMessage, set }
 }

 it('선택 화면에서 곡을 요청하지 않고 곡 찾기를 누르면 선택한 목록만 불러온다', async () => {
  const { sendMessage } = stubDraft()
  await act(async () => { root.render(<App />) })
  expect(element.textContent).toContain('첫 목록')
  expect(element.textContent).toContain('다른 목록')
  expect(element.textContent).toContain('곡 수 확인 전')
  expect(sendMessage.mock.calls).toEqual([[{ type: 'MUMA_IMPORT_STATUS' }]])
  await click('곡 찾기')
  expect(sendMessage).toHaveBeenLastCalledWith({ type: 'MUMA_PLAYLIST_SONGS', platform: 'MELON', playlists: [pending] })
  expect(createJob).toHaveBeenCalledWith('/matches', { tracks: [
   { playlistId: '1', playlistTitle: '첫 목록', position: 1, songId: '9', platform: 'MELON', title: '첫 곡', artists: '가수', album: '' },
  ] })
 })

 it('펼쳐서 불러온 곡의 선택을 저장하고 곡 찾기에서 다시 불러오지 않는다', async () => {
  const { sendMessage, set } = stubDraft()
  await act(async () => { root.render(<App />) })
  await act(async () => element.querySelector<HTMLButtonElement>('[aria-label="첫 목록 곡 목록 펼치기"]')!.click())
  expect(button('첫 곡')).toBeDefined()
  expect(set).toHaveBeenLastCalledWith({ muma_draft_v2: {
   extracted: { extractedAt: 'new', playlists: [loaded, other] },
   selected: { '1:1:9': true, 'playlist:2': false },
  } })
  await click('곡 찾기')
  expect(sendMessage.mock.calls.filter(([message]) => message.type === 'MUMA_PLAYLIST_SONGS')).toHaveLength(1)
  expect(createJob).toHaveBeenCalledTimes(1)
 })

 it('자동 이전에서도 선택한 목록의 곡을 불러온 뒤 이전을 요청한다', async () => {
  const { sendMessage } = stubDraft(undefined, true)
  await act(async () => { root.render(<App />) })
  await click('YouTube Music으로 옮기기')
  expect(sendMessage.mock.calls.map(([message]) => message.type)).toEqual([
   'MUMA_IMPORT_STATUS', 'MUMA_PLAYLIST_SONGS', 'MUMA_GOOGLE_AUTH',
  ])
  expect(sendMessage).toHaveBeenLastCalledWith({
   type: 'MUMA_GOOGLE_AUTH', purpose: 'youtube',
   next: { type: 'move', body: { tracks: [
    { playlistId: '1', playlistTitle: '첫 목록', position: 1, songId: '9', platform: 'MELON', title: '첫 곡', artists: '가수', album: '' },
   ] } },
  })
 })

 it('곡을 불러오지 못하면 선택 화면을 유지하고 검색을 접수하지 않는다', async () => {
  const { set } = stubDraft({ ok: false, error: '곡 요청 실패' })
  await act(async () => { root.render(<App />) })
  await click('곡 찾기')
  expect(element.querySelector('[role="alert"]')?.textContent).toContain('곡 요청 실패')
  expect(button('곡 찾기')?.disabled).toBe(false)
  expect(set).not.toHaveBeenCalled()
  expect(createJob).not.toHaveBeenCalled()
 })
})

describe('다시 가져오기', () => {
 it('가져오는 중에 다시 열면 지난 작업 대신 진행 화면을 보여 주고, 끝나면 새 목록으로 바꾼다', async () => {
  vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ importing: true } as never)
  vi.mocked(api).mockResolvedValue({ id: 'user' } as never)
  await act(async () => { root.render(<App />) })
  expect(element.textContent).toContain('플레이리스트를 불러오는 중이에요')
  const song = { songId: '9', trackNo: 1, title: '새 곡', artist: '가수', album: '' }
  const newValue = { extracted: { extractedAt: 'new', playlists: [{ seq: '1', title: '새 목록', songCount: 1, songs: [song] }] }, selected: { '1:1:9': true } }
  await act(async () => onChanged.addListener.mock.lastCall![0]({ muma_draft_v2: { newValue } }))
  expect(element.textContent).toContain('새 목록')
  expect(element.textContent).toContain('1곡 선택됨')
 })
})

describe('연타 방지', () => {
 it('로그인 버튼을 연달아 눌러도 Google 연결은 한 번만 요청한다', async () => {
  const sendMessage = vi.fn(() => new Promise(() => {}))
  vi.stubGlobal('chrome', { runtime: { sendMessage }, storage: { onChanged, local: { get: vi.fn(async () => ({})) } } })
  vi.mocked(api).mockRejectedValue(new Error('UNAUTHORIZED'))
  await act(async () => { root.render(<App />) })
  const start = button('Google로 시작하기')
  await act(async () => { start.click(); start.click() })
  expect(sendMessage).toHaveBeenCalledTimes(1)
 })
})

describe('이용약관과 개인정보처리방침 동의', () => {
 it('동의하지 않았으면 로그인보다 먼저 동의 화면을 보여 주고, 체크해야 시작할 수 있다', async () => {
  vi.mocked(hasConsented).mockResolvedValueOnce(false)
  vi.mocked(api).mockRejectedValue(new Error('UNAUTHORIZED'))
  await act(async () => { root.render(<App />) })
  expect(element.textContent).toContain('시작하기 전에 확인해 주세요')
  expect([...element.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(expect.arrayContaining([
   'https://muma.page/privacy', 'https://muma.page/terms', 'https://www.youtube.com/t/terms', 'https://policies.google.com/privacy',
  ]))
  expect(button('동의하고 시작하기').disabled).toBe(true)
  await act(async () => element.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click())
  await click('동의하고 시작하기')
  expect(recordConsent).toHaveBeenCalledOnce()
  expect(element.textContent).toContain('Google로 시작하기')
 })
})
