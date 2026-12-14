import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createJob, itemKey, recoverPending } from './client'
const saved: Record<string, unknown> = {}
beforeEach(() => {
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
