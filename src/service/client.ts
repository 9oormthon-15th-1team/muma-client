import type { SourcePlatform } from '../lib/types'
import { errorCode, track } from '../lib/analytics'
// 예전 작업에는 곡 ID가 melonSongId로, 서비스 없이 저장돼 있다.
export interface Source { playlistId: string; playlistTitle: string; position: number; songId?: string; melonSongId?: string; platform?: SourcePlatform; title: string; artists: string; album: string; durationSeconds?: number; key?: string }
export interface Candidate { videoId: string; title: string; artists: { name: string }[] }
/** state가 UNAVAILABLE이면 옮길 서비스에 없는 곡이다. 이전을 접수한 뒤에는 건너뛴 곡의 error에 남는다 */
export interface Item { source: Source; state: string; candidates: Candidate[]; videoId?: string; error?: string; /** 곡의 썸네일로 쓰는 앨범 표지의 ID */ thumbnail?: string | null; /** 그 표지를 받을 수 없을 때 쓸 ID */ fallbackThumbnail?: string | null }
export interface Job { id: string; kind: string; status: string; createdAt: string; data: { items: Item[]; targets: { sourceId: string; title: string; remoteId?: string }[]; error?: string; /** 곡이 바뀔 때마다 느는 번호 */ revision?: number } }
/** 최근 내역에 쓰는 요약. 곡과 후보는 담겨 있지 않다 */
export interface JobSummary { id: string; kind: string; status: string; createdAt: string; tracks: number; targets: Job['data']['targets'] }
const base = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '')
/** 검색이 끝나면 이어서 이전할 작업. retried는 검색에 실패한 곡을 이미 한 번 다시 찾았다는 뜻이다 */
export interface Move { matchId: string; retried?: boolean }
/** 곡을 옮길 서비스의 이름 */
export const DESTINATION = 'YouTube Music'
export const UNAVAILABLE_NOTICE = `${DESTINATION}에서 서비스되지 않는 곡입니다`
export const isRunning = (job?: Pick<Job, 'status'>) => !!job && ['QUEUED', 'RUNNING'].includes(job.status)
/** 사용자가 고르지 않은 곡에 적용할 선택. 서버가 고른 곡을 옮기고, 고르지 못한 곡은 빈 문자열로 제외한다 */
export const defaultChoice = (item: Item) => item.videoId ?? ''
// 서버가 고른 곡을 그대로 옮기고, 고르지 못한 곡은 제외한다.
export const selectionsOf = (job: Job) => job.data.items.map((i) => ({ key: itemKey(i.source), videoId: i.videoId ?? null, skip: !i.videoId }))
/** 서버의 곡 키와 같아야 한다. 멜론은 예전 키를 그대로 쓰고, 다른 서비스는 앞에 서비스를 붙인다 */
export const platformPrefix = (platform?: SourcePlatform) => (platform && platform !== 'MELON' ? `${platform}:` : '')
export const itemKey = (s: Source) => `${platformPrefix(s.platform)}${s.playlistId}:${s.position}:${s.songId ?? s.melonSongId}`
/** 목록과 위치가 달라도 같은 곡이면 같은 값 */
export const songKey = (s: Source) => `${platformPrefix(s.platform)}${s.songId ?? s.melonSongId}`
/** 서버가 저장해 둔 썸네일 이미지의 주소 */
export const thumbnailUrl = (id: string) => `${base}/api/v1/thumbnails/${id}`
export class ApiError extends Error { constructor(public status: number, code: string) { super(code) } }
export async function api<T>(path: string, method = 'GET', body?: unknown, requestKey?: string): Promise<T> {
  const saved = await chrome.storage.local.get('muma_session_v2')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await fetch(`${base}/api/v1${path}`, {
      method, signal: controller.signal,
      headers: { Authorization: `Bearer ${saved.muma_session_v2 ?? ''}`, 'Content-Type': 'application/json', ...(requestKey ? { 'Idempotency-Key': requestKey } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const value = await response.json()
    if (!response.ok) throw new ApiError(response.status, value.code ?? '요청을 처리하지 못했습니다.')
    return value as T
  } finally { clearTimeout(timeout) }
}
export type AfterConnect = { type: 'move'; body: unknown } | { type: 'transfer'; body: unknown } | { type: 'action'; jobId: string; action: string }
// 인증 창이 열리면 팝업이 닫혀 이 함수 뒤의 코드는 실행되지 않을 수 있다. 연결 뒤에 할 일은 next로 넘겨 백그라운드가 처리하게 한다.
export async function google(purpose: 'login' | 'youtube', next?: AfterConnect): Promise<Job | undefined> {
  const response = await chrome.runtime.sendMessage({ type: 'MUMA_GOOGLE_AUTH', purpose, next })
  if (!response?.ok) throw new Error(response?.error ?? 'Google 연결에 실패했습니다.')
  return response.job
}
// 작업 접수는 팝업과 백그라운드 양쪽에서 일어나므로 통계는 createJob 한 곳에서 남긴다.
function trackAccepted(body: unknown) {
  const { tracks, selections } = body as { tracks?: Source[]; selections?: { skip?: boolean; reviewed?: boolean }[] }
  if (tracks) {
    void track('search_started', {
      platform: tracks[0]?.platform ?? 'MELON',
      playlists: new Set(tracks.map((t) => t.playlistId)).size,
      tracks: tracks.length,
    })
  }
  if (selections) {
    const moving = selections.filter((s) => !s.skip)
    void track('transfer_started', {
      tracks: moving.length,
      skipped: selections.length - moving.length,
      reviewed: moving.filter((s) => s.reviewed).length,
    })
  }
}
// Store the complete request before sending so an uncertain response can be retried unchanged.
export async function createJob(path: string, body: unknown): Promise<Job> {
  const encoded = JSON.stringify(body)
  const { muma_pending_v2: pending } = await chrome.storage.local.get('muma_pending_v2')
  const request = pending?.path === path && pending?.encoded === encoded ? pending : { path, encoded, key: crypto.randomUUID() }
  if (pending && (pending.path !== path || pending.encoded !== encoded)) throw new Error('이전 요청의 접수 여부를 먼저 확인해 주세요.')
  await chrome.storage.local.set({ muma_pending_v2: request })
  let job: Job
  try { job = await api<Job>(path, 'POST', body, request.key) } catch (error) {
    void track(path === '/matches' ? 'search_rejected' : 'transfer_rejected', { code: errorCode(error) })
    if (error instanceof ApiError && error.status >= 400 && error.status < 500) await chrome.storage.local.remove('muma_pending_v2')
    throw error
  }
  trackAccepted(body)
  await chrome.storage.local.set({ muma_active_v2: { id: job.id, kind: job.kind } })
  await chrome.storage.local.remove(job.kind === 'TRANSFER' ? ['muma_pending_v2', 'muma_move_v2'] : 'muma_pending_v2')
  return job
}
export async function recoverPending(): Promise<Job | undefined> {
  const { muma_pending_v2: pending } = await chrome.storage.local.get('muma_pending_v2')
  if (!pending) return undefined
  return createJob(pending.path, JSON.parse(pending.encoded))
}
