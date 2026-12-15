import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finishMove } from './move'

const saved: Record<string, unknown> = {}
const source = (position: number) => ({ playlistId: '1', playlistTitle: '목록', position, melonSongId: String(position), title: '곡', artists: '가수', album: '' })
const item = (position: number, state: string, videoId?: string) => ({ source: source(position), state, videoId, candidates: [] })
const match = (status: string, items: unknown[] = [item(1, 'AUTO_SELECTED', 'a')]) => ({ id: 'match', kind: 'MATCH', status, data: { items, targets: [] } })
const transfer = { id: 'transfer', kind: 'TRANSFER', status: 'QUEUED' }
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

/** 요청 순서대로 답하고, 보낸 요청을 "METHOD 경로"로 돌려준다 */
async function run(...replies: (Response | Error)[]) {
  const calls = vi.fn(async (_url: string, _init?: RequestInit) => {
    const next = replies.shift()
    if (!next) throw new Error('예상하지 못한 요청')
    if (next instanceof Error) throw next
    return next
  })
  vi.stubGlobal('fetch', calls)
  const done = finishMove()
  await vi.runAllTimersAsync()
  await done
  return calls.mock.calls.map(([url, init]) => ({ request: `${init?.method} ${url.split('/api/v1')[1]}`, body: init?.body && JSON.parse(String(init.body)) }))
}

beforeEach(() => {
  vi.useFakeTimers()
  for (const key of Object.keys(saved)) delete saved[key]
  saved.muma_move_v2 = { matchId: 'match' }
  vi.stubGlobal('chrome', { storage: { local: {
    get: vi.fn(async (key: string) => ({ [key]: saved[key] })),
    set: vi.fn(async (value: Record<string, unknown>) => Object.assign(saved, value)),
    remove: vi.fn(async (keys: string | string[]) => { for (const key of [keys].flat()) delete saved[key] }),
  } } })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('검색 뒤 이전', () => {
  it('검색이 끝나면 고른 곡은 옮기고 찾지 못한 곡은 제외해 접수한다', async () => {
    const items = [item(1, 'AUTO_SELECTED', 'a'), item(2, 'REVIEW_REQUIRED', 'b'), item(3, 'REVIEW_REQUIRED'), item(4, 'NOT_FOUND')]
    const calls = await run(reply(match('RUNNING')), reply(match('COMPLETED', items)), reply(transfer))
    expect(calls.map((c) => c.request)).toEqual(['GET /matches/match', 'GET /matches/match', 'POST /transfers'])
    expect(calls[2].body.selections.map((s: { videoId: string; skip: boolean }) => [s.videoId, s.skip])).toEqual([['a', false], ['b', false], [null, true], [null, true]])
    expect(saved.muma_active_v2).toEqual({ id: 'transfer', kind: 'TRANSFER' })
    expect(saved.muma_move_v2).toBeUndefined()
  })

  it('이어서 할 이전이 없으면 요청하지 않는다', async () => {
    delete saved.muma_move_v2
    expect(await run()).toEqual([])
  })
})

describe('실패 처리', () => {
  it('검색에 실패한 곡은 한 번만 다시 찾고 나머지를 옮긴다', async () => {
    const items = [item(1, 'AUTO_SELECTED', 'a'), item(2, 'SEARCH_FAILED')]
    const calls = await run(reply(match('COMPLETED', items)), reply(match('QUEUED')), reply(match('COMPLETED', items)), reply(transfer))
    expect(calls.map((c) => c.request)).toEqual(['GET /matches/match', 'POST /matches/match/retry', 'GET /matches/match', 'POST /transfers'])
  })

  it('연결이 끊기면 잠시 뒤 다시 시도한다', async () => {
    const calls = await run(new Error('network'), reply(match('COMPLETED')), new Error('network'), reply(match('COMPLETED')), reply(transfer))
    expect(calls.at(-1)!.request).toBe('POST /transfers')
    expect(saved.muma_move_v2).toBeUndefined()
  })

  it('서버가 거절하면 멈추고 이유를 남긴다', async () => {
    await run(reply(match('COMPLETED')), reply({ code: 'RECONNECT_REQUIRED' }, 401))
    expect(saved.muma_notice_v2).toBe('RECONNECT_REQUIRED')
    expect(saved.muma_move_v2).toBeUndefined()
  })

  it('옮길 곡이 하나도 없으면 접수하지 않고 알린다', async () => {
    const calls = await run(reply(match('COMPLETED', [item(1, 'NOT_FOUND')])))
    expect(calls).toHaveLength(1)
    expect(saved.muma_notice_v2).toBe('NO_TRACKS_SELECTED')
  })
})
