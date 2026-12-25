import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { api, ApiError, createJob } from '../service/client'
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

it('이전 결과에서 서비스되지 않아 빠진 곡의 까닭을 알린다', async () => {
 vi.mocked(api).mockImplementation(async path => {
  if (path === '/me') return { id: 'user' } as never
  const source = { playlistId: '1', playlistTitle: '목록', artists: '가수', album: '' }
  return { id: 'job', kind: 'TRANSFER', status: 'COMPLETED', data: { targets: [], items: [
   { source: { ...source, position: 1, songId: '1', title: '막힌 곡' }, state: 'SKIPPED', error: 'UNAVAILABLE' },
   { source: { ...source, position: 2, songId: '2', title: '못 찾은 곡' }, state: 'SKIPPED' },
  ] } } as never
 })
 await act(async () => { root.render(<App />) })
 expect(element.textContent!.match(/YouTube Music에서 서비스되지 않는 곡입니다/g)).toHaveLength(1)
})

const button = (text: string) => [...element.querySelectorAll('button')].find(b => b.textContent?.includes(text))!
const click = (text: string) => act(async () => button(text).click())
const label = (text: string) => element.querySelector<HTMLButtonElement>(`[aria-label="${text}"]`)!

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
 const open = async (saved: object, previousTargets: { sourceId: string; title: string; remoteId?: string }[] = []) => {
  sendMessage.mockClear()
  vi.stubGlobal('chrome', { runtime: { sendMessage }, storage: { onChanged, local: { set: vi.fn(async () => undefined), get: vi.fn(async () => ({ muma_active_v2: { id: 'job', kind: 'MATCH' }, ...saved })) } } })
  vi.mocked(api).mockImplementation(async path => {
   if (path === '/transfers?summary=true') return [{ targets: previousTargets }] as never
   return (path === '/me' ? { id: 'user' } : job) as never
  })
  await act(async () => { root.render(<App />) })
 }
 it('이전을 이어서 접수하는 동안에는 버튼 없이 진행 화면을 보여 준다', async () => {
  await open({ muma_move_v2: { matchId: 'job' } })
  expect(element.textContent).toContain('YouTube Music에서 찾는 중이에요')
  expect(button('YouTube Music으로 옮기기')).toBeUndefined()
 })
 it('추천 곡은 자동 선택하고 추천이 없는 곡은 제외한 채 바로 옮길 수 있다', async () => {
  await open({})
  expect(button('찾은 곡').textContent).toBe('찾은 곡 1')
  expect(button('확인 필요').textContent).toBe('확인 필요 3')
  expect(button('AI 추천으로 곡 확정하기')).toBeUndefined()
  // 찾은 곡은 확정한 곡으로 보아 후보를 보여 주지 않는다.
  expect(label('자동 곡 후보')).toBeNull()
  expect(element.textContent).not.toContain('후보')
  expect(element.textContent).not.toContain('비슷한 곡')
  await click('확인 필요')
  expect(element.textContent).not.toContain('확인 필요 ·')
  expect(element.textContent).toContain('찾지 못한 곡 1곡')
  // 후보가 없는 곡은 고를 것이 없고, 확인이 필요한 곡의 후보는 누르지 않아도 펼쳐져 있다.
  expect(button('없는 곡')).toBeUndefined()
  expect(label('없는 곡 후보')).toBeNull()
  expect(label('비슷한 곡 후보')).not.toBeNull()
  expect(label('못 찾은 곡 후보')).not.toBeNull()
  // 고르는 곳은 후보뿐이라 곡 줄에는 체크박스가 없다.
  expect([...element.querySelectorAll('button[aria-pressed]')].filter((b) => b.textContent?.includes('비슷한 곡'))).toHaveLength(1)
  // 추천 표시는 서버가 확신하지 못한 곡에만 붙는다.
  const badges = [...element.querySelectorAll('span')].filter((s) => s.textContent === '추천')
  expect(badges).toHaveLength(1)
  expect(badges[0].closest('button')?.textContent).toContain('비슷한 곡')
  expect(sendMessage).toHaveBeenCalledTimes(1)
  expect(sendMessage).toHaveBeenLastCalledWith({ type: 'MUMA_IMPORT_STATUS' })
  expect(element.textContent).toContain('2곡을 플레이리스트로 옮길게요')
  await click('YouTube Music으로 옮기기')
  expect(sendMessage).toHaveBeenLastCalledWith({ type: 'MUMA_GOOGLE_AUTH', purpose: 'youtube', next: { type: 'transfer', body: { matchId: 'job', selections: [
   { key: '1:1:1', videoId: 'a', skip: false, reviewed: false }, { key: '1:2:2', videoId: 'b', skip: false, reviewed: false }, { key: '1:3:3', videoId: null, skip: true, reviewed: false },
   // 서버가 추천하지 않은 곡은 엉뚱한 첫 후보를 옮기지 않고 건너뛴다.
   { key: '1:4:4', videoId: null, skip: true, reviewed: false },
  ] } } })
 })
 it('옮길 서비스에 없는 곡은 흐리게 보여 주고 까닭을 알린다', async () => {
  job.data.items.push({ source: source(5, '막힌 곡'), state: 'UNAVAILABLE', candidates: [] })
  try {
   await open({})
   await click('확인 필요')
   const row = (title: string) => [...element.querySelectorAll('li')].find((li) => li.textContent?.includes(title))!
   expect(row('막힌 곡').textContent).toContain('YouTube Music에서 서비스되지 않는 곡입니다')
   expect(row('막힌 곡').querySelector('.opacity-40')).not.toBeNull()
   expect(row('없는 곡').textContent).toContain('검색 결과 없음')
   expect(row('없는 곡').querySelector('.opacity-40')).toBeNull()
   // 고를 후보가 없으므로 이전할 때 건너뛴다.
   await click('YouTube Music으로 옮기기')
   const sent = sendMessage.mock.lastCall![0] as unknown as { next: { body: { selections: unknown[] } } }
   expect(sent.next.body.selections[4]).toEqual({ key: '1:5:5', videoId: null, skip: true, reviewed: false })
  } finally {
   job.data.items.pop()
  }
 })
 it('여러 목록에 있는 같은 곡은 한 번만 확인하고 모든 목록에 적용한다', async () => {
  const review = job.data.items[1]
  const copy = { ...review, source: { ...review.source, playlistId: '2', playlistTitle: '다른 목록', position: 1 } }
  job.data.items.push(copy)
  try {
   await open({})
   expect(button('찾은 곡').textContent).toBe('찾은 곡 1')
   await click('확인 필요')
   await click('다른 곡')
   await click('YouTube Music으로 옮기기')
   const sent = sendMessage.mock.lastCall![0] as unknown as { next: { body: { selections: { key: string; videoId: string | null }[] } } }
   expect(sent.next.body.selections.filter((s) => s.key.endsWith(':2')).map(({ key, videoId }) => [key, videoId])).toEqual([['1:2:2', 'c'], ['2:1:2', 'c']])
  } finally {
   job.data.items.pop()
  }
 })
 it('확인 필요 탭의 곡도 후보를 고르면 함께 옮긴다', async () => {
  await open({})
  await click('확인 필요')
  expect(element.textContent).toContain('2곡을 플레이리스트로 옮길게요')
  await click('엉뚱한 곡')
  expect(element.textContent).toContain('3곡을 플레이리스트로 옮길게요')
  await click('YouTube Music으로 옮기기')
  const body = (sendMessage.mock.lastCall![0] as unknown as { next: { body: { selections: unknown[] } } }).next.body
  expect(body.selections[3]).toEqual({ key: '1:4:4', videoId: 'd', skip: false, reviewed: true })
 })
 it('자동 선택한 곡을 빼면 옮기지 않는다', async () => {
  await open({ muma_choices_v2: { jobId: 'job', values: { '1:1:1': '', '1:2:2': '' }, reviewed: [] } })
  expect(element.textContent).toContain('옮길 곡이 없어요')
  expect(button('YouTube Music으로 옮기기').disabled).toBe(true)
 })
 describe('곡의 선택을 풀면', () => {
  const pressed = (text: string) => button(text).getAttribute('aria-pressed')
  const selection = async (index: number) => {
   await click('YouTube Music으로 옮기기')
   return (sendMessage.mock.lastCall![0] as unknown as { next: { body: { selections: unknown[] } } }).next.body.selections[index]
  }
  it('그 곡을 옮기지 않고, 다시 넣어도 직접 확인한 곡으로 보내지 않는다', async () => {
   await open({})
   await click('자동 곡')
   expect(pressed('자동 곡')).toBe('false')
   expect(element.textContent).toContain('1곡을 플레이리스트로 옮길게요')
   expect(await selection(0)).toEqual({ key: '1:1:1', videoId: null, skip: true, reviewed: false })
   await click('자동 곡')
   expect(pressed('자동 곡')).toBe('true')
   expect(await selection(0)).toEqual({ key: '1:1:1', videoId: 'a', skip: false, reviewed: false })
  })
  it('확인이 필요한 곡은 고른 후보를 다시 누르면 풀리고, 다른 후보를 눌러 다시 넣는다', async () => {
   await open({})
   await click('확인 필요')
   expect(pressed('비슷한 곡')).toBe('true')
   await click('비슷한 곡')
   expect(pressed('비슷한 곡')).toBe('false')
   expect(await selection(1)).toMatchObject({ videoId: null, skip: true })
   await click('다른 곡')
   expect(await selection(1)).toEqual({ key: '1:2:2', videoId: 'c', skip: false, reviewed: true })
  })
 })
 describe('후보가 많으면', () => {
  const candidates = Array.from({ length: 5 }, (_, n) => ({ videoId: `m${n}`, title: `후보곡 ${n}`, artists: [] }))
  const shown = () => candidates.filter(({ title }) => element.textContent!.includes(title)).length
  const openMany = async (values: Record<string, string>) => {
   job.data.items.push({ source: source(5, '후보 많은 곡'), state: 'REVIEW_REQUIRED', videoId: 'm0', candidates })
   try { await open({ muma_choices_v2: { jobId: 'job', values, reviewed: [] } }) } finally { job.data.items = job.data.items.slice(0, 4) }
   await click('확인 필요')
  }
  it('세 개만 보여 주고 나머지는 눌러서 본다', async () => {
   await openMany({})
   expect(shown()).toBe(3)
   await click('후보 2개 더 보기')
   expect(shown()).toBe(5)
   expect(button('더 보기')).toBeUndefined()
  })
  it('이미 고른 후보가 뒤에 있으면 처음부터 모두 보여 준다', async () => {
   await openMany({ '1:5:5': 'm4' })
   expect(shown()).toBe(5)
   expect(button('후보곡 4').getAttribute('aria-pressed')).toBe('true')
  })
 })
 it('사용자가 직접 고른 후보는 확인한 곡으로 보낸다', async () => {
  await open({})
  await click('확인 필요')
  await click('다른 곡')
  await click('YouTube Music으로 옮기기')
  const body = (sendMessage.mock.lastCall![0] as unknown as { next: { body: { selections: unknown[] } } }).next.body
  expect(body.selections[1]).toEqual({ key: '1:2:2', videoId: 'c', skip: false, reviewed: true })
 })
 it.each([
  ['같은 원본 목록을 옮긴 기록', { sourceId: '1', title: '이전 이름', remoteId: 'previous' }, true],
  ['이름과 숫자 ID만 같은 다른 서비스의 기록', { sourceId: 'GENIE:1', title: '목록', remoteId: 'other' }, false],
  ['대상 목록이 만들어지지 않은 기록', { sourceId: '1', title: '목록' }, false],
 ])('%s에 맞춰 다시 이전하는 경우를 안내한다', async (_name, target, repeated) => {
  await open({}, [target])
  expect(element.textContent?.includes('‘목록’의 이전 기록이 있어요.')).toBe(repeated)
  expect(element.textContent?.includes('새 플레이리스트가 만들어져요.')).toBe(repeated)
  expect(button('YouTube Music으로 옮기기').disabled).toBe(false)
 })
 it('이전 기록 안내를 닫을 수 있다', async () => {
  await open({}, [{ sourceId: '1', title: '목록', remoteId: 'previous' }])
  await act(async () => element.querySelector<HTMLButtonElement>('[aria-label="안내 닫기"]')!.click())
  expect(element.textContent).not.toContain('이전 기록이 있어요.')
 })
})

describe('검색 중인 작업', () => {
 const item = (position: number, title: string, state: string) => ({ source: { playlistId: '1', playlistTitle: '목록', position, songId: String(position), platform: 'MELON', title, artists: '가수', album: '' }, state, candidates: [], ...(state === 'AUTO_SELECTED' ? { videoId: `v${position}` } : {}) })
 const job = (...items: object[]) => ({ id: 'job', kind: 'MATCH', status: 'RUNNING', data: { targets: [], items } })
 const titles = () => [...element.querySelectorAll('[aria-label="찾은 곡"] li')].map((li) => li.querySelector('.text-body-small-bold')!.textContent)
 const open = async (...responses: object[]) => {
  vi.useFakeTimers()
  vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn(async () => ({ importing: false })) }, storage: { onChanged, local: { set: vi.fn(async () => undefined), get: vi.fn(async () => ({ muma_active_v2: { id: 'job', kind: 'MATCH' } })) } } })
  vi.mocked(api).mockReset().mockImplementation(async path => (path === '/me' ? { id: 'user' } : responses.length > 1 ? responses.shift() : responses[0]) as never)
  await act(async () => { root.render(<App />) })
 }
 const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
 const requests = () => vi.mocked(api).mock.calls.filter(([path]) => path === '/matches/job').length
 afterEach(() => { vi.useRealTimers() })

 it('찾은 곡을 검색이 끝나기 전에 새로 찾은 순서로 보여 준다', async () => {
  await open(
   job(item(1, '첫 곡', 'PENDING'), item(2, '둘째 곡', 'PENDING'), item(3, '셋째 곡', 'PENDING')),
   job(item(1, '첫 곡', 'PENDING'), item(2, '둘째 곡', 'AUTO_SELECTED'), item(3, '셋째 곡', 'PENDING')),
   job(item(1, '첫 곡', 'AUTO_SELECTED'), item(2, '둘째 곡', 'AUTO_SELECTED'), item(3, '셋째 곡', 'NOT_FOUND')),
  )
  expect(titles()).toEqual([])
  await wait(500)
  expect(titles()).toEqual(['둘째 곡'])
  await wait(500)
  expect(titles()).toEqual(['첫 곡', '둘째 곡'])
 })
 it('처음 15초는 자주 확인하고 그 뒤에는 간격을 늘린다', async () => {
  await open(job(item(1, '첫 곡', 'PENDING')))
  const opened = requests()
  await wait(15_000)
  const fast = requests() - opened
  await wait(20_000)
  expect(fast).toBeGreaterThanOrEqual(28)
  expect(requests() - opened - fast).toBeLessThanOrEqual(11)
 })
})

describe('바뀐 곡만 받기', () => {
 const source = (n: number) => ({ playlistId: '1', playlistTitle: '목록', position: n, songId: String(n), title: `곡 ${n}`, artists: '가수' })
 const thumbnail = 'a'.repeat(64)
 const fallbackThumbnail = 'b'.repeat(64)
 afterEach(() => { vi.useRealTimers() })
 it('진행 중에는 마지막 번호 뒤에 바뀐 곡만 받아 화면에 합친다', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn(async () => ({ importing: false })) }, storage: { onChanged, local: { get: vi.fn(async () => ({ muma_active_v2: { id: 'job', kind: 'MATCH' } })) } } })
  const reply = (revision: number, ...items: object[]) => ({ id: 'job', kind: 'MATCH', status: 'RUNNING', data: { items, targets: [], revision } })
  const replies: Record<string, object> = {
   '/me': { id: 'user' },
   '/matches/job': reply(1, { source: source(1), state: 'AUTO_SELECTED', videoId: 'a', candidates: [] }, { source: source(2), state: 'PENDING', candidates: [] }),
   '/matches/job?since=1': reply(2, { source: source(2), state: 'AUTO_SELECTED', videoId: 'b', candidates: [], thumbnail, fallbackThumbnail }),
   '/matches/job?since=2': reply(2),
  }
  vi.mocked(api).mockReset().mockImplementation(async path => replies[path] as never)
  await act(async () => { root.render(<App />) })
  await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
  expect(vi.mocked(api).mock.calls.map(([path]) => path)).toEqual(['/me', '/matches/job', '/matches/job?since=1', '/matches/job?since=2'])
  expect(element.textContent).toContain('곡 1')
  expect(element.textContent).toContain('곡 2')
  // 표지는 그 곡에만 보이고, 화면 기록에도 담긴다.
  const covers = () => [...element.querySelectorAll<HTMLImageElement>('[aria-label="찾은 곡"] img')]
  const fail = () => act(async () => { covers()[0].dispatchEvent(new Event('error')) })
  const placeholders = () => element.querySelectorAll('[aria-label="찾은 곡"] li [aria-hidden] svg').length
  expect(covers().map((image) => image.src)).toEqual([expect.stringMatching(new RegExp(`/api/v1/thumbnails/${thumbnail}$`))])
  expect(covers()[0].closest('.amp-block, [data-amp-block]')).toBeNull()
  expect(placeholders()).toBe(1)
  // 원본 서비스의 표지를 받지 못하면 찾은 곡의 표지를, 그것도 받지 못하면 기본 그림을 보여 준다.
  await fail()
  expect(covers().map((image) => image.src)).toEqual([expect.stringMatching(new RegExp(`${fallbackThumbnail}$`))])
  await fail()
  expect(covers()).toEqual([])
  expect(placeholders()).toBe(2)
 })
 it('최근 내역은 요약으로 보여 주고, 누른 작업만 전체를 받는다', async () => {
  vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn(async () => ({ importing: false })) }, storage: { onChanged, local: { set: vi.fn(async () => undefined), get: vi.fn(async () => ({})) } } })
  const replies: Record<string, object> = {
   '/me': { id: 'user' },
   '/transfers?summary=true': [{ id: 'moved', kind: 'TRANSFER', status: 'COMPLETED', createdAt: '2026-12-20T00:00:00Z', tracks: 120, targets: [] }],
   '/matches?summary=true': [],
   '/transfers/moved': { id: 'moved', kind: 'TRANSFER', status: 'COMPLETED', data: { items: [{ source: source(1), state: 'ADDED' }], targets: [], revision: 3 } },
  }
  vi.mocked(api).mockReset().mockImplementation(async path => replies[path] as never)
  await act(async () => { root.render(<App />) })
  await click('최근 내역')
  expect(element.textContent).toContain('이전 · 120곡')
  expect(api).not.toHaveBeenCalledWith('/transfers/moved')
  await click('이전 · 120곡')
  expect(element.textContent).toContain('실제 추가 1곡')
 })
})

it('확인되지 않은 곡을 최종 결과에 표시하고 대조나 계속하기를 요구하지 않는다', async () => {
 const job = { id: 'job', kind: 'TRANSFER', status: 'PARTIAL', data: {
  targets: [],
  items: [{ source: { playlistId: '1', position: 1, songId: '1', title: '확인되지 않은 곡', artists: '가수' }, state: 'UNCONFIRMED' }],
 } }
 vi.mocked(api).mockImplementation(async path => (path === '/me' ? { id: 'user' } : job) as never)
 await act(async () => { root.render(<App />) })

 expect(element.textContent).toContain('추가 여부 미확인 1곡')
 expect(element.textContent).toContain('확인되지 않은 곡')
 expect(button('실제 목록과 대조하기')).toBeUndefined()
 expect(button('이전 계속하기')).toBeUndefined()
})

describe('곡 찾기 방식', () => {
 const song = { songId: '9', trackNo: 1, title: '새 곡', artist: '가수', album: '', albumId: '88', coverUrl: 'https://image.genie.co.kr/Y/IMAGE/IMG_ALBUM/a.JPG' }
 const extracted = { extractedAt: '', playlists: [{ seq: '7', title: '지니 목록', songCount: 1, songs: [song], platform: 'GENIE' }] }
 const track = { playlistId: '7', playlistTitle: '지니 목록', position: 1, songId: '9', platform: 'GENIE', title: '새 곡', artists: '가수', album: '', albumId: '88', coverUrl: 'https://image.genie.co.kr/Y/IMAGE/IMG_ALBUM/a.JPG' }
 it('예전에 AI 추천을 켰어도 플레이리스트 선택 화면에서는 곡 찾기만 한다', async () => {
  const sendMessage = vi.fn(async () => ({ importing: false, ok: true }))
  const set = vi.fn(async () => undefined)
  vi.stubGlobal('chrome', { runtime: { sendMessage }, storage: { onChanged, local: { set, remove: vi.fn(async () => undefined), get: vi.fn(async () => ({ muma_auto_confirm_v2: true, muma_draft_v2: { extracted, selected: { 'GENIE:7:1:9': true } } })) } } })
  vi.mocked(api).mockResolvedValue({ id: 'user' } as never)
  vi.mocked(createJob).mockResolvedValue({ id: 'match', kind: 'MATCH', status: 'QUEUED', createdAt: '', data: { items: [], targets: [] } })
  await act(async () => { root.render(<App />) })
  expect(button('AI 추천으로 곡 확정하기')).toBeUndefined()
  expect(button('YouTube Music으로 옮기기')).toBeUndefined()
  await click('곡 찾기')
  expect(createJob).toHaveBeenCalledWith('/matches', { tracks: [track] })
  expect(sendMessage).toHaveBeenCalledTimes(1)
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

 function stubDraft(response: Response = { ok: true, playlists: [loaded] }) {
  const extracted = { extractedAt: 'new', playlists: [pending, other] }
  const saved = { muma_draft_v2: { extracted, selected: { 'playlist:1': true, 'playlist:2': false } } }
  const sendMessage = vi.fn(async ({ type }: { type: string }) => type === 'MUMA_PLAYLIST_SONGS' ? response : { importing: false })
  const set = vi.fn(async (value: object) => { Object.assign(saved, value) })
  vi.stubGlobal('chrome', {
   runtime: { sendMessage },
   storage: { onChanged, local: { get: vi.fn(async () => saved), set, remove: vi.fn(async () => undefined) } },
  })
  vi.mocked(api).mockResolvedValue({ id: 'user' } as never)
  vi.mocked(createJob).mockReset().mockResolvedValue({ id: 'match', kind: 'MATCH', status: 'QUEUED', createdAt: '', data: { items: [], targets: [] } })
  return { sendMessage, set }
 }

 it('펼치지 않아도 백그라운드가 읽은 곡을 합쳐 보여 주고, 고른 목록을 다 읽을 때까지 곡 찾기를 막는다', async () => {
  const { sendMessage } = stubDraft()
  sendMessage.mockResolvedValue({ importing: false, loadingSongs: true } as never)
  await act(async () => { root.render(<App />) })
  expect(button('곡 불러오는 중 0/2').disabled).toBe(true)
  expect(sendMessage.mock.calls).toEqual([[{ type: 'MUMA_IMPORT_STATUS' }]])
  const songs = (playlists: object[], done: boolean) => act(async () =>
   onChanged.addListener.mock.lastCall![0]({ muma_songs_v2: { newValue: { extractedAt: 'new', playlists, done } } }))
  // 고르지 않은 목록은 아직 읽는 중이어도 곡을 찾을 수 있다.
  await songs([loaded], false)
  expect(element.textContent).toContain('1곡 선택됨')
  expect(button('곡 찾기').disabled).toBe(false)
  await songs([loaded, { ...loaded, seq: '2', title: other.title }], true)
  expect(element.textContent).not.toContain('불러오는 중')
  await click('곡 찾기')
  expect(sendMessage.mock.calls.filter(([m]) => m.type === 'MUMA_PLAYLIST_SONGS')).toHaveLength(0)
  expect(vi.mocked(createJob).mock.lastCall![1]).toMatchObject({ tracks: [{ playlistId: '1', songId: '9' }] })
 })

 it('다시 열면 이미 읽은 곡을 보여 주고 남은 목록을 이어서 읽게 한다', async () => {
  const { sendMessage } = stubDraft()
  const get = vi.mocked(chrome.storage.local.get as unknown as () => Promise<object>)
  const saved = await get()
  get.mockResolvedValue({ ...saved, muma_songs_v2: { extractedAt: 'new', playlists: [loaded], done: false } })
  await act(async () => { root.render(<App />) })
  expect(element.textContent).toContain('1곡 선택됨')
  expect(sendMessage).toHaveBeenLastCalledWith({ type: 'MUMA_SONGS_RESUME' })
 })

 it('읽지 못한 목록이 있으면 곡 찾기를 누를 때 선택한 목록만 불러온다', async () => {
  const { sendMessage } = stubDraft()
  await act(async () => { root.render(<App />) })
  expect(element.textContent).toContain('첫 목록')
  expect(element.textContent).toContain('다른 목록')
  expect(element.textContent).toContain('곡 수 확인 전')
  expect(sendMessage.mock.calls).toEqual([[{ type: 'MUMA_IMPORT_STATUS' }], [{ type: 'MUMA_SONGS_RESUME' }]])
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

 describe('읽지 못한 목록이 있으면', () => {
  const ask = vi.fn()
  const open = async (selected: Record<string, boolean>) => {
   ask.mockReset()
   vi.stubGlobal('confirm', ask)
   stubDraft({ ok: true, playlists: [loaded] })
   const get = vi.mocked(chrome.storage.local.get as unknown as () => Promise<{ muma_draft_v2: { selected: object } }>)
   Object.assign((await get()).muma_draft_v2.selected, selected)
   await act(async () => { root.render(<App />) })
  }
  it('이름을 알리고, 동의하면 그 목록만 빼고 찾는다', async () => {
   await open({ 'playlist:2': true })
   ask.mockReturnValue(true)
   await click('곡 찾기')
   expect(ask.mock.lastCall![0]).toContain("'다른 목록' 목록의 곡을 읽지 못했어요.")
   expect(vi.mocked(createJob).mock.lastCall![1]).toMatchObject({ tracks: [{ playlistId: '1', songId: '9' }] })
  })
  it('취소하면 접수하지 않는다', async () => {
   await open({ 'playlist:2': true })
   ask.mockReturnValue(false)
   await click('곡 찾기')
   expect(createJob).not.toHaveBeenCalled()
   expect(button('곡 찾기')).toBeDefined()
  })
  it('남는 곡이 없으면 묻지 않고 이유를 알린다', async () => {
   await open({ 'playlist:1': false, 'playlist:2': true })
   await click('곡 찾기')
   expect(ask).not.toHaveBeenCalled()
   expect(element.querySelector('[role="alert"]')?.textContent).toContain("'다른 목록' 목록의 곡을 읽지 못했어요.")
   expect(createJob).not.toHaveBeenCalled()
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

describe('YouTube 연결이 빠진 로그인', () => {
 const open = async (youtubeConnected: boolean, answer: object = { ok: true }, saved: object = {}) => {
  const sendMessage = vi.fn(async ({ type }: { type: string }) => type === 'MUMA_GOOGLE_AUTH' ? answer : { importing: false })
  vi.stubGlobal('chrome', { runtime: { sendMessage }, storage: { onChanged, local: { get: vi.fn(async () => saved), remove: vi.fn(async () => undefined) } } })
  vi.mocked(api).mockResolvedValue({ id: 'user', youtubeConnected } as never)
  await act(async () => { root.render(<App />) })
  return sendMessage
 }

 it('가져오기 대신 YouTube 연결을 먼저 보여 준다', async () => {
  await open(false)
  expect(button('YouTube 연결하기')).toBeDefined()
  expect(element.textContent).toContain('YouTube 계정 관리 항목을 체크해 주세요')
  expect(button('멜론에서 가져오기')).toBeUndefined()
  expect(button('지니에서 가져오기')).toBeUndefined()
  // 연결하지 않아도 내역과 계정은 볼 수 있다.
  expect(button('최근 내역')).toBeDefined()
  expect(button('계정 관리')).toBeDefined()
 })

 it('로그인 직후에는 화면과 같은 내용의 알림을 겹쳐 띄우지 않고, 다른 이유는 알린다', async () => {
  await open(false, undefined, { muma_notice_v2: 'YOUTUBE_PERMISSION_REQUIRED' })
  expect(button('YouTube 연결하기')).toBeDefined()
  expect(element.querySelector('[role="alert"]')).toBeNull()
  await act(async () => root.unmount())
  root = createRoot(element)
  await open(false, undefined, { muma_notice_v2: 'YOUTUBE_CONNECT_FAILED' })
  expect(element.querySelector('[role="alert"]')?.textContent).toContain('YouTube를 확인하지 못했어요')
 })

 it('연결하면 가져오기 버튼을 보여 준다', async () => {
  const sendMessage = await open(false)
  await click('YouTube 연결하기')
  expect(sendMessage).toHaveBeenLastCalledWith({ type: 'MUMA_GOOGLE_AUTH', purpose: 'youtube', next: undefined })
  expect(button('YouTube 연결하기')).toBeUndefined()
  expect(button('멜론에서 가져오기')).toBeDefined()
 })

 it('다시 연결하지 못하면 이유를 알리고 연결 화면에 머문다', async () => {
  await open(false, { ok: false, error: 'YOUTUBE_PERMISSION_REQUIRED' })
  await click('YouTube 연결하기')
  expect(element.querySelector('[role="alert"]')?.textContent).toContain('YouTube 권한이 빠졌어요')
  expect(button('YouTube 연결하기')).toBeDefined()
 })

 it('이미 연결했으면 바로 가져올 수 있다', async () => {
  await open(true)
  expect(button('YouTube 연결하기')).toBeUndefined()
  expect(button('멜론에서 가져오기')).toBeDefined()
 })
})

describe('Google 로그인', () => {
 it('로그인 실패 안내를 로그인 화면에서 표시하고 다음 성공 때 다시 띄우지 않는다', async () => {
  const failure = 'Google 연결에 실패했습니다. 다시 연결해 주세요.'
  const saved: { muma_notice_v2?: string } = { muma_notice_v2: failure }
  const sendMessage = vi.fn(async ({ type }) => type === 'MUMA_GOOGLE_AUTH' ? { ok: true } : { importing: false })
  const remove = vi.fn(async () => { delete saved.muma_notice_v2 })
  vi.stubGlobal('chrome', { runtime: { sendMessage }, storage: { onChanged, local: { get: vi.fn(async () => ({ ...saved })), remove } } })
  vi.mocked(api).mockRejectedValueOnce(new ApiError(401, 'UNAUTHORIZED')).mockResolvedValue({ id: 'user' } as never)

  await act(async () => { root.render(<App />) })
  expect(element.querySelector('[role="alert"]')?.textContent).toContain(failure)
  expect(remove).toHaveBeenCalledWith('muma_notice_v2')

  await click('Google로 시작하기')
  expect(button('Google로 시작하기')).toBeUndefined()
  expect(element.querySelector('[role="alert"]')).toBeNull()
 })

 it('로그인 버튼을 연달아 눌러도 Google 연결은 한 번만 요청한다', async () => {
  const sendMessage = vi.fn(() => new Promise(() => {}))
  vi.stubGlobal('chrome', { runtime: { sendMessage }, storage: { onChanged, local: { get: vi.fn(async () => ({})) } } })
  vi.mocked(api).mockRejectedValue(new ApiError(401, 'UNAUTHORIZED'))
  await act(async () => { root.render(<App />) })
  const start = button('Google로 시작하기')
  await act(async () => { start.click(); start.click() })
  expect(sendMessage).toHaveBeenCalledTimes(1)
 })
})

describe('서버에 닿지 못할 때', () => {
 it('로그인 화면 대신 다시 시도 화면을 보여 주고, 연결되면 홈으로 간다', async () => {
  vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn(async () => ({ importing: false })) }, storage: { onChanged, local: { get: vi.fn(async () => ({})) } } })
  vi.mocked(api).mockReset().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ id: 'user' } as never)
  await act(async () => { root.render(<App />) })
  expect(element.textContent).toContain('서버에 연결하지 못했어요')
  expect(button('Google로 시작하기')).toBeUndefined()
  await click('다시 시도')
  expect(element.textContent).toContain('내 플레이리스트를 옮겨볼까요?')
 })
})

describe('한 번에 옮길 수 있는 곡 수', () => {
 const open = async (...counts: number[]) => {
  const playlists = counts.map((count, list) => ({ seq: String(list + 1), title: `목록${list + 1}`, songCount: count, songs: Array.from({ length: count }, (_, i) => ({ songId: String(i + 1), trackNo: i + 1, title: '곡', artist: '가수', album: '' })) }))
  const selected = Object.fromEntries(playlists.flatMap((p) => p.songs.map((song, i) => [`${p.seq}:${i + 1}:${song.songId}`, true])))
  vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn(async () => ({ importing: false })) }, storage: { onChanged, local: { get: vi.fn(async () => ({ muma_draft_v2: { extracted: { extractedAt: 'now', playlists }, selected } })), set: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) } } })
  vi.mocked(api).mockReset().mockResolvedValue({ id: 'user' } as never)
  vi.mocked(createJob).mockReset().mockResolvedValue({ id: 'match', kind: 'MATCH', status: 'RUNNING', data: { items: [], targets: [] } } as never)
  await act(async () => { root.render(<App />) })
  await click('곡 찾기')
 }
 it('목록 하나가 1,000곡을 넘으면 그 목록을 알리고 접수하지 않는다', async () => {
  await open(1, 1001)
  expect(element.querySelector('[role="alert"]')?.textContent).toContain("플레이리스트 하나에서 1,000곡까지 옮길 수 있어요. '목록2'")
  expect(createJob).not.toHaveBeenCalled()
 })
 it('모두 합쳐 5,000곡을 넘으면 고른 곡 수를 알리고 접수하지 않는다', async () => {
  await open(1000, 1000, 1000, 1000, 1000, 1)
  expect(element.querySelector('[role="alert"]')?.textContent).toContain('한 번에 모두 5,000곡까지 옮길 수 있어요. 지금 5,001곡을 골랐어요.')
  expect(createJob).not.toHaveBeenCalled()
 })
 it('한도까지는 접수한다', async () => {
  await open(1000, 1000, 1000, 1000, 1000)
  expect(createJob).toHaveBeenCalledOnce()
 })
})

describe('이전을 중단했을 때', () => {
 it('이미 보낸 곡의 결과를 이어서 확인해 실제로 옮긴 곡 수를 보여 준다', async () => {
  vi.useFakeTimers()
  try {
   const job = (state: string) => ({ id: 'job', kind: 'TRANSFER', status: 'CANCELLED', data: { targets: [], items: [{ source: { playlistId: '1', position: 1, songId: '1', title: '곡', artists: '가수' }, state }] } })
   let latest = job('INTENT')
   vi.mocked(api).mockReset().mockImplementation(async (path) => (path === '/me' ? { id: 'user' } : latest) as never)
   await act(async () => { root.render(<App />) })
   expect(element.textContent).toContain('추가 여부 미확인 1곡')
   latest = job('ADDED')
   await act(async () => { await vi.advanceTimersByTimeAsync(500) })
   expect(element.textContent).toContain('실제 추가 1곡')
   const calls = vi.mocked(api).mock.calls.length
   await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
   expect(api).toHaveBeenCalledTimes(calls)
  } finally { vi.useRealTimers() }
 })
})

describe('계정 관리', () => {
 const ask = vi.fn()
 const clear = vi.fn(async () => undefined)
 const remove = vi.fn<(keys: string | string[]) => Promise<void>>(async () => undefined)
 const open = async (status: string) => {
  ask.mockReset()
  clear.mockClear()
  remove.mockClear()
  vi.stubGlobal('confirm', ask)
  vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn(async () => ({ importing: false })) }, storage: { onChanged, local: { get: vi.fn(async () => ({})), clear, remove } } })
  vi.mocked(api).mockReset().mockImplementation(async (path, method = 'GET') => (path === '/transfers?summary=true' && method === 'GET' ? [{ id: 'move', status }] : { id: 'user' }) as never)
  await act(async () => { root.render(<App />) })
  await click('계정 관리')
 }
 it('로그아웃 시 약관 동의 키를 지우지 않고 세션과 작업 키만 지운다', async () => {
  await open('COMPLETED')
  await click('로그아웃')
  expect(clear).not.toHaveBeenCalled()
  expect(remove).toHaveBeenCalledWith(expect.arrayContaining(['muma_session_v2', 'muma_active_v2', 'muma_viewed_v1']))
  expect(remove.mock.calls[0][0]).not.toContain('muma_consent_v1')
 })
 it('YouTube 연결을 해제하면 결과를 알린다', async () => {
  await open('COMPLETED')
  await click('YouTube 연결 해제')
  expect(ask).not.toHaveBeenCalled()
  expect(api).toHaveBeenCalledWith('/auth/google/disconnect', 'POST')
  expect(element.querySelector('[role="alert"]')?.textContent).toContain('YouTube 연결을 해제했어요')
 })
 it.each([
  ['YouTube 연결 해제', '/auth/google/disconnect', 'POST'],
  ['로그아웃', '/auth/logout', 'POST'],
  ['계정과 내역 삭제', '/me', 'DELETE'],
 ])('이전 중에 %s를 누르면 경고하고, 취소하면 그대로 둔다', async (label, path, method) => {
  await open('RUNNING')
  ask.mockReturnValue(false)
  await click(label)
  expect(ask.mock.lastCall![0]).toContain('플레이리스트를 옮기는 중이에요')
  expect(api).not.toHaveBeenCalledWith(path, method)
  ask.mockReturnValue(true)
  await click(label)
  expect(api).toHaveBeenCalledWith(path, method)
 })
 it('이전 중에 계정을 삭제하면 이전부터 중단한다', async () => {
  await open('RUNNING')
  ask.mockReturnValue(true)
  await click('계정과 내역 삭제')
  const calls = vi.mocked(api).mock.calls.map(([path]) => path)
  expect(calls.indexOf('/transfers/move/cancel')).toBeGreaterThan(-1)
  expect(calls.indexOf('/transfers/move/cancel')).toBeLessThan(calls.lastIndexOf('/me'))
 })
})

describe('결과를 본 통계', () => {
 const result = (status: string, state: string) => ({ id: 'job', kind: 'TRANSFER', status, data: { targets: [], items: [
  { source: { playlistId: '1', position: 1, songId: '1', title: '첫 곡', artists: '가수' }, state },
 ] } })
 const request = vi.fn(async (_url: string, _init: { body: string }) => new Response('{}'))
 const results = () => request.mock.calls.map(([, init]) => JSON.parse(init.body).events[0]).filter((e) => e.event_type === 'transfer_result_viewed')
 const open = async (job: object) => {
  vi.mocked(api).mockImplementation(async (path) => (path === '/me' ? { id: 'user' } : job) as never)
  await act(async () => { root.render(<App />) })
 }
 const reopen = async (job: object) => {
  await act(async () => root.unmount())
  root = createRoot(element)
  await open(job)
 }
 beforeEach(() => {
  const saved: Record<string, unknown> = { muma_active_v2: { id: 'job', kind: 'TRANSFER' }, muma_analytics_v1: { deviceId: 'device' } }
  request.mockClear()
  vi.stubEnv('VITE_AMPLITUDE_API_KEY', 'test-key')
  vi.stubGlobal('fetch', request)
  vi.stubGlobal('chrome', { runtime: { getManifest: () => ({ version: '1.2.3' }), sendMessage: vi.fn(async () => ({ importing: false })) }, storage: { onChanged, local: {
   get: vi.fn(async () => ({ ...saved })), set: vi.fn(async (value: object) => { Object.assign(saved, value) }), remove: vi.fn(async () => undefined),
  } } })
 })
 afterEach(() => vi.unstubAllEnvs())

 it('팝업을 다시 열어도 같은 결과는 한 번만 남긴다', async () => {
  await open(result('COMPLETED', 'ADDED'))
  await reopen(result('COMPLETED', 'ADDED'))
  expect(results()).toHaveLength(1)
  expect(results()[0].event_properties).toEqual({ status: 'COMPLETED', added: 1, failed: 0 })
 })
 it('중단한 이전은 들어간 곡을 확인한 뒤에 남긴다', async () => {
  await open(result('CANCELLED', 'INTENT'))
  expect(results()).toHaveLength(0)
  await reopen(result('CANCELLED', 'ADDED'))
  expect(results()).toHaveLength(1)
  expect(results()[0].event_properties).toMatchObject({ status: 'CANCELLED', added: 1 })
 })
})

describe('이용약관과 개인정보처리방침 동의', () => {
 const storage = () => {
  const local = { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) }
  vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn(async () => ({ importing: false })) }, storage: { onChanged, local } })
  return local
 }
 it('동의하지 않았으면 로그인보다 먼저 동의 화면을 보여 주고, 체크해야 시작할 수 있다', async () => {
  vi.mocked(hasConsented).mockResolvedValueOnce(false)
  vi.mocked(api).mockRejectedValue(new ApiError(401, 'UNAUTHORIZED'))
  const local = storage()
  await act(async () => { root.render(<App />) })
  expect(element.textContent).toContain('시작하기 전에 확인해 주세요')
  // 수집 내용은 처리방침 링크만이 아니라 이 화면에서 알리고, 동의하기 전에는 켜지 않는다.
  expect(element.textContent).toContain('앨범 표지가 보이는 화면 기록을 Amplitude에 보내요')
  expect(local.set).not.toHaveBeenCalled()
  expect([...element.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(expect.arrayContaining([
   'https://muma.page/privacy', 'https://muma.page/terms', 'https://www.youtube.com/t/terms', 'https://policies.google.com/privacy',
  ]))
  expect(button('동의하고 시작하기').disabled).toBe(true)
  await act(async () => element.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click())
  await click('동의하고 시작하기')
  expect(recordConsent).toHaveBeenCalledOnce()
  expect(element.textContent).toContain('Google로 시작하기')
  expect(local.set).toHaveBeenCalledWith({ muma_analytics_v1: { deviceId: expect.any(String) } })
 })
})
