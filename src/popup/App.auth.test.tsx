import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { api, ApiError } from '../service/client'
import { hasConsented, recordConsent } from '../lib/policy'
import { mountPopupContainer, onChanged, type MountedApp } from './testHelpers'

vi.mock('../service/client', async original => ({ ...await original<typeof import('../service/client')>(), api: vi.fn(), createJob: vi.fn(), recoverPending: vi.fn(async () => undefined) }))
// 동의 화면은 따로 확인하고, 다른 시험은 이미 동의한 사용자로 본다.
vi.mock('../lib/policy', async original => ({ ...await original<typeof import('../lib/policy')>(), hasConsented: vi.fn(async () => true), recordConsent: vi.fn(async () => undefined) }))

let root: Root
let element: HTMLDivElement
let mounted: MountedApp
const button = (text: string) => mounted.button(text)
const click = (text: string) => mounted.click(text)

beforeEach(() => {
  mounted = mountPopupContainer()
  root = mounted.root
  element = mounted.element
})
afterEach(async () => {
  await mounted.cleanup()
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
