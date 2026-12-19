import { api, createJob, type AfterConnect, type Job } from '../service/client'
import { importPlaylists, isImporting, loadPlaylistSongs } from './playlistImport'
import { finishMove } from './move'

const base = import.meta.env.VITE_API_BASE_URL.replace(/\/$/, '')
const key = 'muma_session_v2'
async function initialize() {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  await chrome.storage.local.remove(['spotify_access_token', 'spotify_refresh_token', 'spotify_expires_at', 'popup_session_v1'])
}
void initialize()
chrome.runtime.onInstalled.addListener(() => { void initialize() })
// 워커나 브라우저가 다시 켜지면 하던 이전을 이어서 한다.
void finishMove()
chrome.runtime.onStartup.addListener(() => { void finishMove() })

async function connectGoogle(purpose: 'login' | 'youtube') {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const encode = (v: Uint8Array) => btoa(String.fromCharCode(...v)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const verifier = encode(bytes)
  const challenge = encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
  const saved = await chrome.storage.local.get(key)
  const start = await fetch(`${base}/api/v1/auth/google/start`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(saved[key] ? { Authorization: `Bearer ${saved[key]}` } : {}) },
    body: JSON.stringify({ purpose, challenge }),
  })
  if (!start.ok) throw new Error('Google 연결을 시작하지 못했습니다.')
  const { url, state } = await start.json() as { url: string; state: string }
  const redirect = await chrome.identity.launchWebAuthFlow({ url, interactive: true })
  if (!redirect?.startsWith(chrome.identity.getRedirectURL('muma'))) throw new Error('Google 연결이 취소되었습니다.')
  const result = new URL(redirect)
  if (result.searchParams.get('state') !== state) throw new Error('인증 응답을 확인할 수 없습니다.')
  const exchange = await fetch(`${base}/api/v1/auth/google/exchange`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: result.searchParams.get('code'), verifier }),
  })
  if (!exchange.ok) throw new Error('로그인을 완료하지 못했습니다.')
  const { token } = await exchange.json() as { token: string }
  await chrome.storage.local.set({ [key]: token })
}

const isConnected = () => api<{ youtubeConnected: boolean }>('/me').then((me) => me.youtubeConnected, () => false)

async function continueAfterConnect(next: AfterConnect): Promise<Job> {
  if (next.type === 'move') {
    const job = await createJob('/matches', next.body)
    await chrome.storage.local.set({ muma_move_v2: { matchId: job.id } })
    await chrome.storage.local.remove('muma_draft_v2')
    void finishMove()
    return job
  }
  if (next.type === 'transfer') return createJob('/transfers', next.body)
  return api<Job>(`/transfers/${next.jobId}/${next.action}`, 'POST')
}

// 인증 창이 열리면 팝업이 닫힌다. 팝업의 코드는 거기서 멈추므로 연결 뒤의 작업까지 여기서 마치고 팝업을 다시 연다.
async function connectAndContinue(purpose: 'login' | 'youtube', next?: AfterConnect): Promise<{ ok: boolean; job?: Job; error?: string }> {
  if (next && await isConnected()) return { ok: true, job: await continueAfterConnect(next) }
  await connectGoogle(purpose)
  return { ok: true, job: next && await continueAfterConnect(next) }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.tab || !sender.url?.startsWith(chrome.runtime.getURL(''))) return
  if (message.type === 'MUMA_IMPORT_START') void importPlaylists(message.platform === 'GENIE' ? 'GENIE' : 'MELON')
  if (message.type === 'MUMA_IMPORT_START' || message.type === 'MUMA_IMPORT_STATUS') {
    respond({ importing: isImporting() })
    return
  }
  if (message.type === 'MUMA_PLAYLIST_SONGS') {
    void loadPlaylistSongs(message.platform, message.playlists).then(
      (playlists) => respond({ ok: true, playlists }),
      (error: Error) => respond({ ok: false, error: error.message }),
    )
    return true
  }
  if (message.type !== 'MUMA_GOOGLE_AUTH') return
  void (async () => {
    try {
      respond(await connectAndContinue(message.purpose, message.next))
    } catch (e) {
      const error = e instanceof Error ? e.message : 'Google 연결에 실패했습니다. 다시 연결해 주세요.'
      // 팝업이 이미 닫혔으면 응답을 받을 곳이 없으므로 다음에 열 때 보여 줄 안내를 남긴다.
      await chrome.storage.local.set({ muma_notice_v2: error })
      respond({ ok: false, error })
    }
    await chrome.action.openPopup().catch(() => {})
  })()
  return true
})
