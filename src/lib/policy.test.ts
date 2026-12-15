import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hasConsented, POLICY_VERSION, recordConsent } from './policy'

describe('동의 기록', () => {
  let saved: Record<string, unknown>
  beforeEach(() => {
    saved = {}
    vi.stubGlobal('chrome', { storage: { local: {
      get: vi.fn(async (key: string) => (key in saved ? { [key]: saved[key] } : {})),
      set: vi.fn(async (value: object) => { Object.assign(saved, value) }),
    } } })
  })

  it('동의하면 지금 버전으로 기록한다', async () => {
    expect(await hasConsented()).toBe(false)
    await recordConsent()
    expect(await hasConsented()).toBe(true)
    expect(saved.muma_consent_v1).toMatchObject({ version: POLICY_VERSION })
  })

  it('예전 버전에 동의했으면 다시 묻는다', async () => {
    saved.muma_consent_v1 = { version: '2000-01-01', agreedAt: '' }
    expect(await hasConsented()).toBe(false)
  })
})
