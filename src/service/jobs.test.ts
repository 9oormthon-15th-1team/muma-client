import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, type Item, type Job } from './client'
import { fetchSummaries, refreshJob } from './jobs'
vi.mock('./client', async (original) => ({ ...await original<typeof import('./client')>(), api: vi.fn() }))

const item = (position: number, state: string): Item => ({ source: { playlistId: '1', playlistTitle: '목록', position, songId: String(position), title: `곡 ${position}`, artists: '가수', album: '' }, state, candidates: [] })
const job = (status: string, items: Item[], revision?: number, kind = 'MATCH'): Job => ({ id: 'job', kind, status, createdAt: '', data: { items, targets: [], revision } })

beforeEach(() => { vi.mocked(api).mockReset() })

describe('작업 새로 받기', () => {
  it('마지막으로 받은 번호를 보내고 바뀐 곡만 제자리에 바꾼다', async () => {
    const before = job('RUNNING', [item(1, 'PENDING'), item(2, 'PENDING'), item(3, 'AUTO_SELECTED')], 4)
    vi.mocked(api).mockResolvedValue(job('COMPLETED', [item(2, 'NOT_FOUND')], 5))
    const after = await refreshJob(before)
    expect(api).toHaveBeenCalledWith('/matches/job?since=4')
    expect(after.status).toBe('COMPLETED')
    expect(after.data.revision).toBe(5)
    expect(after.data.items.map((i) => [i.source.position, i.state])).toEqual([[1, 'PENDING'], [2, 'NOT_FOUND'], [3, 'AUTO_SELECTED']])
  })

  it('바뀐 곡이 없어도 상태와 만든 목록은 새로 받는다', async () => {
    const latest = job('CANCELLED', [], 4, 'TRANSFER')
    latest.data.targets = [{ sourceId: '1', title: '목록', remoteId: 'PL1' }]
    vi.mocked(api).mockResolvedValue(latest)
    const after = await refreshJob(job('RUNNING', [item(1, 'ADDED')], 4, 'TRANSFER'))
    expect(api).toHaveBeenCalledWith('/transfers/job?since=4')
    expect(after.status).toBe('CANCELLED')
    expect(after.data.targets[0].remoteId).toBe('PL1')
    expect(after.data.items).toHaveLength(1)
  })

  it('번호를 주지 않는 서버에서는 전체를 받는다', async () => {
    const latest = job('RUNNING', [item(1, 'AUTO_SELECTED')])
    vi.mocked(api).mockResolvedValue(latest)
    expect(await refreshJob(job('RUNNING', [item(1, 'PENDING')]))).toBe(latest)
    expect(api).toHaveBeenCalledWith('/matches/job')
  })
})

it('최근 내역은 요약만 받는다', async () => {
  vi.mocked(api).mockResolvedValue([])
  await fetchSummaries('MATCH')
  await fetchSummaries('TRANSFER')
  expect(vi.mocked(api).mock.calls).toEqual([['/matches?summary=true'], ['/transfers?summary=true']])
})
