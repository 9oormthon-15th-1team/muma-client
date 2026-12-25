import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { api } from '../service/client'
import { mountPopupContainer, onChanged, type MountedApp } from './testHelpers'

vi.mock('../service/client', async original => ({ ...await original<typeof import('../service/client')>(), api: vi.fn(), createJob: vi.fn(), recoverPending: vi.fn(async () => undefined) }))
// 동의 화면은 따로 확인하고, 다른 시험은 이미 동의한 사용자로 본다.
vi.mock('../lib/policy', async original => ({ ...await original<typeof import('../lib/policy')>(), hasConsented: vi.fn(async () => true), recordConsent: vi.fn(async () => undefined) }))

let root: Root
let element: HTMLDivElement
let mounted: MountedApp
const button = (text: string) => mounted.button(text)

beforeEach(() => {
  mounted = mountPopupContainer()
  root = mounted.root
  element = mounted.element
})
afterEach(async () => {
  await mounted.cleanup()
})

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

