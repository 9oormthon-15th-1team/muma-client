// 사용자가 동의하는 문서. 내용이 바뀌면 POLICY_VERSION을 올려 다시 동의를 받는다.
export const POLICY_VERSION = '2026-12-24'
export const PRIVACY_URL = 'https://muma.page/privacy'
export const TERMS_URL = 'https://muma.page/terms'
// YouTube API 정책상 YouTube 서비스 약관과 Google 개인정보처리방침 링크를 보여야 한다.
export const YOUTUBE_TERMS_URL = 'https://www.youtube.com/t/terms'
export const GOOGLE_PRIVACY_URL = 'https://policies.google.com/privacy'
// 사용자가 muma의 Google 권한을 직접 취소하는 곳
export const GOOGLE_PERMISSIONS_URL = 'https://myaccount.google.com/connections'

export const CONSENT_KEY = 'muma_consent_v1'

/** 지금 버전의 문서에 동의했는지 */
export async function hasConsented(): Promise<boolean> {
  const saved = await chrome.storage.local.get(CONSENT_KEY)
  return saved[CONSENT_KEY]?.version === POLICY_VERSION
}

export async function recordConsent(): Promise<void> {
  await chrome.storage.local.set({ [CONSENT_KEY]: { version: POLICY_VERSION, agreedAt: new Date().toISOString() } })
}
