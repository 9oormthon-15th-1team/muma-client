import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createJob, itemKey, recoverPending } from './client'
import { track } from '../lib/analytics'
vi.mock('../lib/analytics', async original => ({ ...await original<typeof import('../lib/analytics')>(), track: vi.fn() }))
const saved: Record<string, unknown> = {}
beforeEach(() => {
 vi.mocked(track).mockClear()
 for (const key of Object.keys(saved)) delete saved[key]
 vi.stubGlobal('chrome', { storage: { local: {
  get: vi.fn(async (key: string) => ({ [key]: saved[key] })),
  set: vi.fn(async (value: Record<string, unknown>) => Object.assign(saved, value)),
  remove: vi.fn(async (key: string) => { delete saved[key] }),
 } } })
 vi.stubGlobal('fetch', vi.fn())
})
describe('durable submissions', () => {
 it('preserves request key and payload when the response is lost', async () => {
  vi.mocked(fetch).mockRejectedValueOnce(new Error('network'))
  await expect(createJob('/matches', { tracks: [1] })).rejects.toThrow('network')
  const first = saved.muma_pending_v2
  vi.mocked(fetch).mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'job', kind: 'MATCH' }) } as Response)
  await recoverPending()
  const options = vi.mocked(fetch).mock.calls[1][1]!
  expect((options.headers as Record<string, string>)['Idempotency-Key']).toBe((first as { key: string }).key)
  expect(options.body).toBe('{"tracks":[1]}')
  expect(saved.muma_pending_v2).toBeUndefined()
  expect(saved.muma_active_v2).toEqual({ id: 'job', kind: 'MATCH' })
 })
 it('does not replace an unresolved request with changed contents', async () => {
  vi.mocked(fetch).mockRejectedValue(new Error('network'))
  await expect(createJob('/matches', { tracks: [1] })).rejects.toThrow()
  await expect(createJob('/matches', { tracks: [2] })).rejects.toThrow('접수 여부')
  expect(fetch).toHaveBeenCalledTimes(1)
 })
 it('identifies duplicate songs by their occurrence', () => {
  const source = { playlistId: '1', playlistTitle: '목록', position: 1, melonSongId: '2', title: '곡', artists: '가수', album: '' }
  expect(itemKey(source)).not.toBe(itemKey({ ...source, position: 2 }))
 })
})

describe('작업 접수 통계', () => {
 const source = (playlistId: string, position: number) => ({ playlistId, playlistTitle: '비밀 목록', position, songId: String(position), platform: 'GENIE', title: '곡', artists: '가수', album: '' })
 it('접수한 뒤 수만 남기고 곡과 목록 이름은 남기지 않는다', async () => {
  vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ id: 'job', kind: 'MATCH' }) } as Response)
  await createJob('/matches', { tracks: [source('1', 1), source('1', 2), source('2', 1)] })
  expect(vi.mocked(track).mock.calls).toEqual([['search_started', { platform: 'GENIE', playlists: 2, tracks: 3 }]])
 })
 it('이전에서는 옮길 곡, 제외한 곡, 직접 고른 곡의 수를 남긴다', async () => {
  vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ id: 'job', kind: 'TRANSFER' }) } as Response)
  await createJob('/transfers', { matchId: 'match', selections: [{ key: '1', videoId: 'a', skip: false, reviewed: true }, { key: '2', videoId: 'b' }, { key: '3', videoId: null, skip: true }] })
  expect(vi.mocked(track).mock.calls).toEqual([['transfer_started', { tracks: 2, skipped: 1, reviewed: 1 }]])
 })
 it('서버가 거절하면 이유 코드를 남긴다', async () => {
  vi.mocked(fetch).mockResolvedValue({ ok: false, status: 429, json: async () => ({ code: 'DAILY_SEARCH_LIMIT' }) } as Response)
  await expect(createJob('/matches', { tracks: [] })).rejects.toThrow()
  expect(vi.mocked(track).mock.calls).toEqual([['search_rejected', { code: 'DAILY_SEARCH_LIMIT' }]])
 })
})
