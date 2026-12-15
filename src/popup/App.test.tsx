import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { api } from '../service/client'
vi.mock('../service/client', async original => ({ ...await original<typeof import('../service/client')>(), api: vi.fn(), recoverPending: vi.fn(async () => undefined) }))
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
 const source = (position: number, title: string) => ({ playlistId: '1', playlistTitle: '목록', position, melonSongId: String(position), title, artists: '가수', album: '' })
 const job = { id: 'job', kind: 'MATCH', status: 'COMPLETED', data: { targets: [], items: [
  { source: source(1, '자동 곡'), state: 'AUTO_SELECTED', videoId: 'a', candidates: [] },
  { source: source(2, '비슷한 곡'), state: 'REVIEW_REQUIRED', videoId: 'b', candidates: [] },
  { source: source(3, '없는 곡'), state: 'NOT_FOUND', candidates: [] },
 ] } }
 const sendMessage = vi.fn(async (message: { type: string }) => message.type === 'MUMA_GOOGLE_AUTH' ? { ok: true, job } : { importing: false })
 const open = async (saved: object) => {
  sendMessage.mockClear()
  vi.stubGlobal('chrome', { runtime: { sendMessage }, storage: { onChanged, local: { get: vi.fn(async () => ({ muma_active_v2: { id: 'job', kind: 'MATCH' }, ...saved })) } } })
  vi.mocked(api).mockImplementation(async path => (path === '/me' ? { id: 'user' } : job) as never)
  await act(async () => { root.render(<App />) })
 }
 it('이전을 이어서 접수하는 동안에는 버튼 없이 진행 화면을 보여 준다', async () => {
  await open({ muma_move_v2: { matchId: 'job' } })
  expect(element.textContent).toContain('YouTube Music에서 찾는 중이에요')
  expect(button('YouTube Music으로 옮기기')).toBeUndefined()
 })
 it('이전을 접수하지 못했으면 후보를 묻지 않고 다시 옮길 수 있다', async () => {
  await open({})
  expect(element.textContent).toContain('2곡을 비공개 목록으로 옮길게요')
  await click('YouTube Music으로 옮기기')
  expect(sendMessage).toHaveBeenLastCalledWith({ type: 'MUMA_GOOGLE_AUTH', purpose: 'youtube', next: { type: 'transfer', body: { matchId: 'job', selections: [
   { key: '1:1:1', videoId: 'a', skip: false }, { key: '1:2:2', videoId: 'b', skip: false }, { key: '1:3:3', videoId: null, skip: true },
  ] } } })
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
