import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compareVersions, release, skipReason } from './webstore.mjs'

const revision = (state: string, crxVersion: string) => ({ state, distributionChannels: [{ deployPercentage: 100, crxVersion }] })
const published = { publishedItemRevisionStatus: revision('PUBLISHED', '0.3.1') }

describe('버전 비교', () => {
  it('자릿수가 달라도 숫자로 비교한다', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0)
    expect(compareVersions('1.0', '1.0.0')).toBe(0)
    expect(compareVersions('0.3.1', '0.3.2')).toBeLessThan(0)
  })
})

describe('심사를 신청할지 정하기', () => {
  it('공개된 버전보다 높을 때만 신청한다', () => {
    expect(skipReason('0.3.2', published)).toBeUndefined()
    expect(skipReason('0.3.1', published)).toContain('공개되어 있습니다')
    expect(skipReason('0.3.0', published)).toContain('공개되어 있습니다')
  })

  it('같은 버전이 심사 중이면 건너뛰고, 다른 버전이 심사 중이면 멈춘다', () => {
    const pending = { ...published, submittedItemRevisionStatus: revision('PENDING_REVIEW', '0.3.2') }
    expect(skipReason('0.3.2', pending)).toContain('이미 심사 중')
    expect(() => skipReason('0.3.3', pending)).toThrow('0.3.2 버전이 심사 중입니다')
  })

  it('거절되거나 취소된 심사는 새 버전을 막지 않는다', () => {
    for (const state of ['REJECTED', 'CANCELLED']) {
      expect(skipReason('0.3.3', { ...published, submittedItemRevisionStatus: revision(state, '0.3.2') })).toBeUndefined()
    }
  })
})

describe('올리고 심사 신청하기', () => {
  const request = vi.fn()
  const reply = (body: object, status = 200) => new Response(JSON.stringify(body), { status })
  const run = (version = '0.3.2') => release({
    version, zip: Buffer.from('zip'), token: 'token', publisherId: 'publisher', extensionId: 'extension', wait: async () => undefined, log: () => undefined,
  })
  const called = () => request.mock.calls.map(([url]) => String(url).replace('https://chromewebstore.googleapis.com/', ''))

  beforeEach(() => { request.mockReset(); vi.stubGlobal('fetch', request) })
  afterEach(() => vi.unstubAllGlobals())

  it('업로드가 끝나면 통과 즉시 공개되도록 신청한다', async () => {
    request.mockResolvedValueOnce(reply(published))
      .mockResolvedValueOnce(reply({ uploadState: 'IN_PROGRESS' }))
      .mockResolvedValueOnce(reply({ lastAsyncUploadState: 'SUCCEEDED' }))
      .mockResolvedValueOnce(reply({ state: 'PENDING_REVIEW' }))
    expect(await run()).toBe(true)
    const item = 'v2/publishers/publisher/items/extension'
    expect(called()).toEqual([`${item}:fetchStatus`, `upload/${item}:upload`, `${item}:fetchStatus`, `${item}:publish`])
    expect(JSON.parse(request.mock.calls[3][1].body)).toEqual({ publishType: 'DEFAULT_PUBLISH' })
  })

  it('이미 공개된 버전이면 올리지 않는다', async () => {
    request.mockResolvedValueOnce(reply(published))
    expect(await run('0.3.1')).toBe(false)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('업로드에 실패하면 심사를 신청하지 않는다', async () => {
    request.mockResolvedValueOnce(reply(published)).mockResolvedValueOnce(reply({ uploadState: 'FAILED' }))
    await expect(run()).rejects.toThrow('업로드를 마치지 못했습니다: FAILED')
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('스토어가 거절하면 이유를 알린다', async () => {
    request.mockResolvedValueOnce(reply({ error: { message: '권한 없음' } }, 403))
    await expect(run()).rejects.toThrow(/fetchStatus 요청이 실패했습니다\(HTTP 403\).*권한 없음/)
  })
})
