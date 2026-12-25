import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { api, ApiError, google, isRunning, recoverPending, type AfterConnect, type Job } from '../service/client'
import { fetchJob, fetchSummaries } from '../service/jobs'
import { needsSongs, withSongs, withSongSelection, type LoadedSongs } from '../lib/playlistPreview'
import type { ExtractResult } from '../lib/types'
import { hasConsented, recordConsent } from '../lib/policy'
import { enableAnalytics, track } from '../lib/analytics'
import { ERROR_MESSAGES, errorText } from './messages'

export type Selection = Record<string, boolean>
export type Draft = { extracted: ExtractResult; selected: Selection }

// 로그아웃·탈퇴 시 지울 세션/작업 키. 약관 동의(muma_consent_v1)와 분석 설정(muma_analytics_v1)은 남겨 둔다.
export const SESSION_STORAGE_KEYS = [
  'muma_session_v2',
  'muma_active_v2',
  'muma_draft_v2',
  'muma_songs_v2',
  'muma_move_v2',
  'muma_pending_v2',
  'muma_choices_v2',
  'muma_notice_v2',
  'muma_viewed_v1',
]

interface AuthSessionCallbacks {
  setError: Dispatch<SetStateAction<string>>
  setExtracting: Dispatch<SetStateAction<boolean>>
  setMovingId: Dispatch<SetStateAction<string | undefined>>
  setJob: Dispatch<SetStateAction<Job | undefined>>
  setExtracted: Dispatch<SetStateAction<ExtractResult | undefined>>
  setSelected: Dispatch<SetStateAction<Selection>>
  setLoadingSongs: Dispatch<SetStateAction<boolean>>
  onSignedOut: () => void
}

/**
 * 이용약관 동의 확인, Google 로그인/YouTube 연결, 세션 복구, 로그아웃·계정 삭제 흐름을 담당한다.
 */
export function useAuthSession({
  setError,
  setExtracting,
  setMovingId,
  setJob,
  setExtracted,
  setSelected,
  setLoadingSongs,
  onSignedOut,
}: AuthSessionCallbacks) {
  const [checking, setChecking] = useState(true)
  // 이용약관과 개인정보처리방침에 동의했는지. 확인하기 전에는 undefined다
  const [consented, setConsented] = useState<boolean>()
  const [signed, setSigned] = useState(false)
  // 로그인했지만 YouTube를 연결하지 않아 옮길 수 없는 상태
  const [youtubeMissing, setYoutubeMissing] = useState(false)
  // 서버에 닿지 못해 로그인했는지 확인하지 못한 상태
  const [unreachable, setUnreachable] = useState(false)

  const load = async () => {
    // 로그인 실패 안내도 다음 재시도 전에 표시해야 하므로 세션 확인보다 먼저 읽는다.
    const { muma_notice_v2: notice } = await chrome.storage.local.get('muma_notice_v2')
    if (notice) {
      await chrome.storage.local.remove('muma_notice_v2')
      setError(ERROR_MESSAGES[notice] ?? notice)
    }
    try {
      const { youtubeConnected } = await api<{ youtubeConnected: boolean }>('/me')
      setYoutubeMissing(youtubeConnected === false)
    } catch (e) {
      // 서버가 로그인을 거절했을 때만 로그인 화면을 보여 준다. 닿지 못한 것이면 로그인은 그대로일 수 있다.
      setUnreachable(!(e instanceof ApiError && e.status === 401))
      return
    }
    setUnreachable(false)
    setSigned(true)
    const status = await chrome.runtime.sendMessage({ type: 'MUMA_IMPORT_STATUS' })
    if (status?.importing) {
      setExtracting(true)
      return
    }
    // 지난 작업을 확인하지 못해도 이유를 알리고 고르던 목록은 보여 준다.
    const pending = await recoverPending().catch((e) => { setError(errorText(e)); return undefined })
    const saved = await chrome.storage.local.get(['muma_active_v2', 'muma_draft_v2', 'muma_move_v2', 'muma_songs_v2'])
    setMovingId(saved.muma_move_v2?.matchId)
    if (pending) {
      setJob(pending)
      return
    }
    // 이어서 볼 것이 없으면 첫 화면이 같은 안내를 하므로, 제목을 가리는 알림은 지운다.
    if (!saved.muma_active_v2 && !saved.muma_draft_v2) {
      setError((previous) => (previous === ERROR_MESSAGES.YOUTUBE_PERMISSION_REQUIRED ? '' : previous))
    }
    if (saved.muma_active_v2) {
      try {
        setJob(await fetchJob(saved.muma_active_v2.kind, saved.muma_active_v2.id))
      } catch (e) {
        // 보관 기간이 지났거나 없는 작업은 잊는다.
        if (e instanceof ApiError && [404, 410].includes(e.status)) await chrome.storage.local.remove('muma_active_v2')
        else setError(errorText(e))
      }
    }
    if (saved.muma_draft_v2) {
      const { extracted, selected }: Draft = saved.muma_draft_v2
      const songs: LoadedSongs | undefined = saved.muma_songs_v2
      const loaded = songs?.extractedAt === extracted.extractedAt ? songs.playlists : []
      const playlists = withSongs(extracted.playlists, loaded)
      setExtracted({ ...extracted, playlists })
      setSelected(withSongSelection(selected, loaded))
      setLoadingSongs(Boolean(status?.loadingSongs))
      // 읽다가 끊겼거나 읽지 못한 목록이 있으면 이어서 읽는다.
      if (!status?.loadingSongs && playlists.some(needsSongs)) void chrome.runtime.sendMessage({ type: 'MUMA_SONGS_RESUME' })
    }
  }

  useEffect(() => {
    void hasConsented().then(setConsented)
    void load().catch(() => {}).finally(() => setChecking(false))
  }, [])

  // 처음 동의한 직후도 한 번 연 것으로 센다.
  useEffect(() => { if (consented) void track('popup_opened') }, [consented])

  const signOut = async () => {
    await chrome.storage.local.remove(SESSION_STORAGE_KEYS)
    setSigned(false)
    onSignedOut()
  }

  const runningTransfers = async () => (await fetchSummaries('TRANSFER')).filter(isRunning)

  /** 이전 중이면 끊긴다고 알리고 계속할지 묻는다. */
  const confirmInterrupt = async (action: string) =>
    (await runningTransfers()).length === 0 ||
    confirm(`플레이리스트를 옮기는 중이에요. ${action} 이전이 중간에 멈춰요. 계속할까요?\n\n멈춘 이전은 YouTube를 다시 연결한 뒤 최근 내역에서 이어갈 수 있어요.`)

  const agreeConsent = async () => {
    await recordConsent()
    await enableAnalytics()
    setConsented(true)
  }

  const login = async () => {
    await google('login')
    await load()
  }

  const connectYoutube = async (next?: AfterConnect) => {
    const started = await google('youtube', next)
    setYoutubeMissing(false)
    return started
  }

  const disconnectYoutube = async () => {
    if (!await confirmInterrupt('YouTube 연결을 해제하면')) return
    await api('/auth/google/disconnect', 'POST')
    setYoutubeMissing(true)
    setError('YouTube 연결을 해제했어요. 첫 화면에서 다시 연결할 수 있어요.')
  }

  const logout = async () => {
    if (!await confirmInterrupt('로그아웃하면')) return
    await api('/auth/logout', 'POST')
    await signOut()
  }

  const deleteAccount = async () => {
    const running = await runningTransfers()
    const warning = running.length > 0 ? '플레이리스트를 옮기는 중이에요. 계정을 삭제하면 이전이 중단되고 이어갈 수 없어요.\n\n' : ''
    if (!confirm(`${warning}muma 계정과 이전 내역을 삭제할까요? Google에 생성된 목록은 유지됩니다.`)) return
    // 그사이 끝난 이전은 중단할 수 없지만 삭제에는 문제가 없다.
    for (const { id } of running) await api(`/transfers/${id}/cancel`, 'POST').catch(() => {})
    await api('/me', 'DELETE')
    await signOut()
  }

  return {
    checking,
    consented,
    signed,
    youtubeMissing,
    unreachable,
    load,
    agreeConsent,
    login,
    connectYoutube,
    disconnectYoutube,
    logout,
    deleteAccount,
    signOut,
    runningTransfers,
    confirmInterrupt,
  }
}
