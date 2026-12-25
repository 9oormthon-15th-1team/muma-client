import { useEffect, useRef, useState } from 'react'
import { api, ApiError, createJob, defaultChoice, google, isRunning, itemKey, recoverPending, type AfterConnect, type Job, type JobSummary } from '../service/client'
import { fetchJob, fetchSummaries, refreshJob } from '../service/jobs'
import { needsSongs, pendingPlaylistKey, songKeys, songSelectionKey, withSongs, withSongSelection, type LoadedSongs } from '../lib/playlistPreview'
import { PrimaryButton, ScreenLayout, ScreenHeader } from '../components/ui'
import type { ExtractResult, Playlist, SourcePlatform } from '../lib/types'
import { MainScreen } from './screens/MainScreen'
import { HomeScreen } from './screens/HomeScreen'
import { SelectScreen } from './screens/SelectScreen'
import { MatchingScreen, VinylMatching } from './screens/MatchingScreen'
import { CandidateScreen } from './screens/CandidateScreen'
import { ResultScreen } from './screens/ResultScreen'
import { HistoryScreen } from './screens/HistoryScreen'
import { AccountScreen } from './screens/AccountScreen'
import { ConsentScreen } from './screens/ConsentScreen'
import { hasConsented, recordConsent } from '../lib/policy'
import { enableAnalytics, track, trackOnce } from '../lib/analytics'

const FAST_POLL_MS = 500
const POLL_MS = 2000
const FAST_POLL_PERIOD_MS = 15_000
// 찾은 곡이 바로 보이도록 처음에는 자주 확인한다. 계속 자주 확인하면 서버의 시간당 요청 한도를 넘으므로 곧 간격을 늘린다.
// 중단한 이전의 결과를 기다리는 최대 시간. 서버가 다시 시작되면 결과가 오지 않을 수 있다.
const SETTLE_MS = 120_000
const pollDelay = (elapsed: number) => (elapsed < FAST_POLL_PERIOD_MS ? FAST_POLL_MS : POLL_MS)

// 서버가 받는 곡 수(muma.max-tracks, muma.max-playlist-tracks)와 같아야 한다.
const MAX_TRACKS = 5000
const MAX_PLAYLIST_TRACKS = 1000

const labels: Record<string, string> = {
  QUEUED: '접수됨',
  RUNNING: '진행 중',
  COMPLETED: '처리 완료',
  PARTIAL: '일부 실패',
  FAILED: '실패',
  CANCELLED: '중단됨',
  RECONNECT_REQUIRED: 'Google 재연결 필요',
  QUOTA_PAUSED: '오늘의 이전 한도에 도달했습니다',
}
const messages: Record<string, string> = {
  ACTIVE_JOB_EXISTS: '이미 진행 중인 작업이 있어요. 최근 내역에서 확인해 주세요.',
  RATE_LIMITED: '요청이 많아요. 잠시 후 다시 시도해 주세요.',
  DAILY_SEARCH_LIMIT: `하루에 찾을 수 있는 ${MAX_TRACKS.toLocaleString()}곡을 넘어요. 곡을 줄이거나 내일 다시 시도해 주세요.`,
  WAIT_FOR_SAFE_STOP: '진행 중인 작업이 아직 끝나지 않았어요. 잠시 후 다시 삭제해 주세요.',
  MAINTENANCE: '지금은 점검 중이에요. 잠시 후 다시 시도해 주세요.',
  'Failed to fetch': '서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.',
  SESSION_EXPIRED: '로그인이 만료됐어요. 다시 로그인해 주세요.',
  UNAUTHORIZED: '로그인이 만료됐어요. 다시 로그인해 주세요.',
  RECONNECT_REQUIRED: 'Google 연결이 끊겼어요. 옮기기를 다시 눌러 주세요.',
  YOUTUBE_PERMISSION_REQUIRED: 'YouTube 권한이 빠졌어요. 옮기려면 Google 화면에서 YouTube 계정 관리 항목을 체크해 주세요.',
  YOUTUBE_CHANNEL_REQUIRED: '이 Google 계정에는 YouTube 채널이 없어요. YouTube에서 채널을 만든 뒤 다시 연결해 주세요.',
  YOUTUBE_CONNECT_FAILED: 'YouTube를 확인하지 못했어요. 옮길 때 한 번 더 연결해 주세요.',
  QUOTA_PAUSED: '오늘의 이전 한도에 도달했어요. 내일 다시 시도해 주세요.',
  GOOGLE_ACCOUNT_MISMATCH: '로그인한 계정과 다른 Google 계정이에요. 같은 계정으로 연결해 주세요.',
  GOOGLE_AUTH_CANCELLED: 'Google 연결을 취소했어요. 다시 시도해 주세요.',
  GOOGLE_AUTH_FAILED: 'Google 연결에 실패했어요. 다시 시도해 주세요.',
  INVALID_OAUTH_STATE: '연결 시간이 지났어요. 다시 시도해 주세요.',
  CHANNEL_MISMATCH:'이전을 시작할 때 사용한 YouTube 채널로 연결해 주세요.',
  NO_TRACKS_SELECTED: 'YouTube Music에서 옮길 수 있는 곡을 찾지 못했어요.',
  'The user did not approve access.': 'Google 연결 창이 닫혀 연결하지 못했어요. 다시 시도해 주세요.',
}

type View = 'home' | 'flow' | 'history' | 'account'
type Selection = Record<string, boolean>
type Draft = { extracted: ExtractResult; selected: Selection }

const selectionKeys = (playlist: Playlist) => {
  if (!playlist.pendingSongs) return songKeys(playlist).map(({ key }) => key)
  return playlist.pendingSongs.expectedCount === 0 ? [] : [pendingPlaylistKey(playlist)]
}

const errorText = (e: unknown) => {
  const message = e instanceof Error ? e.message : '처리하지 못했습니다.'
  return messages[message] ?? message
}

/** 중단했지만 이미 보낸 곡이 들어갔는지 서버가 아직 확인하는 중인지 */
const isSettling = (job: Job) => job.status === 'CANCELLED' && job.data.items.some((i) => i.state === 'INTENT')

// 로그아웃·탈퇴 시 지울 세션/작업 키. 약관 동의(muma_consent_v1)와 분석 설정(muma_analytics_v1)은 남겨 둔다.
const SESSION_STORAGE_KEYS = [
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

const quoteTitles = (playlists: Playlist[]) =>
  playlists.slice(0, 3).map((p) => `'${p.title}'`).join(', ') + (playlists.length > 3 ? ` 외 ${playlists.length - 3}개` : '')

export function App() {
  const [checking, setChecking] = useState(true)
  // 이용약관과 개인정보처리방침에 동의했는지. 확인하기 전에는 undefined다
  const [consented, setConsented] = useState<boolean>()
  const [signed, setSigned] = useState(false)
  // 로그인했지만 YouTube를 연결하지 않아 옮길 수 없는 상태
  const [youtubeMissing, setYoutubeMissing] = useState(false)
  // 서버에 닿지 못해 로그인했는지 확인하지 못한 상태
  const [unreachable, setUnreachable] = useState(false)
  const [busy, setBusy] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [error, setError] = useState('')
  const [view, setView] = useState<View>('flow')
  const [extracted, setExtracted] = useState<ExtractResult>()
  const [selected, setSelected] = useState<Selection>({})
  // 백그라운드가 모든 목록의 곡을 이어서 읽는 중인지
  const [loadingSongs, setLoadingSongs] = useState(false)
  const [job, setJob] = useState<Job>()
  // 검색이 끝나면 백그라운드가 이어서 이전할 검색 작업
  const [movingId, setMovingId] = useState<string>()
  // 확인 화면에서 곡별로 고른 영상. 빈 문자열은 이번 이전에서 제외한다는 뜻이다
  const [choices, setChoices] = useState<Record<string, string>>({})
  // 사용자가 후보를 직접 고른 곡. 이 선택만 다른 사용자와 나누는 곡 연결에 반영된다
  const [reviewed, setReviewed] = useState<string[]>([])
  const [history, setHistory] = useState<JobSummary[]>([])

  // busy는 다시 그려진 뒤에야 버튼을 막으므로, 그 전의 연타는 ref로 막는다.
  const running = useRef(false)
  const run = async (action: () => Promise<void>) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (e) {
      setError(errorText(e))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const load = async () => {
    // 로그인 실패 안내도 다음 재시도 전에 표시해야 하므로 세션 확인보다 먼저 읽는다.
    const { muma_notice_v2: notice } = await chrome.storage.local.get('muma_notice_v2')
    if (notice) {
      await chrome.storage.local.remove('muma_notice_v2')
      setError(messages[notice] ?? notice)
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
      setError((previous) => (previous === messages.YOUTUBE_PERMISSION_REQUIRED ? '' : previous))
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

  // 백그라운드가 이전을 접수하거나 가져오기를 마치면, 열려 있는 팝업의 화면을 바꾼다.
  useEffect(() => {
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (changes.muma_move_v2) setMovingId(changes.muma_move_v2.newValue?.matchId)
      const active = changes.muma_active_v2?.newValue
      if (active?.kind === 'TRANSFER') void fetchJob(active.kind, active.id).then((next) => { setJob(next); setView('flow') }).catch(() => {})
      const draft = changes.muma_draft_v2
      if (draft?.newValue && draft.newValue.extracted.extractedAt !== draft.oldValue?.extracted.extractedAt) {
        setExtracted(draft.newValue.extracted)
        setSelected(draft.newValue.selected)
        setJob(undefined)
        setView('flow')
        setExtracting(false)
      }
      const songs: LoadedSongs | undefined = changes.muma_songs_v2?.newValue
      if (songs) {
        setLoadingSongs(!songs.done)
        setExtracted((previous) => previous?.extractedAt === songs.extractedAt
          ? { ...previous, playlists: withSongs(previous.playlists, songs.playlists) } : previous)
        setSelected((previous) => withSongSelection(previous, songs.playlists))
      }
      const notice = changes.muma_notice_v2?.newValue
      if (notice) {
        setError(messages[notice] ?? notice)
        setExtracting(false)
        void chrome.storage.local.remove('muma_notice_v2')
      }
    }
    chrome.storage.onChanged.addListener(onChanged)
    return () => chrome.storage.onChanged.removeListener(onChanged)
  }, [])

  const moving = !!job && job.id === movingId
  useEffect(() => {
    const settling = !!job && isSettling(job)
    if (!job || !(isRunning(job) || moving || settling)) return
    let current = true
    // 그 뒤에 바뀐 곡만 받아 합치도록 마지막으로 받은 작업을 기억한다.
    let known = job
    let timer: ReturnType<typeof setTimeout>
    const started = Date.now()
    const next = () => {
      if (settling && Date.now() - started > SETTLE_MS) return
      timer = setTimeout(() => {
        void refreshJob(known)
          .then((latest) => {
            known = latest
            if (current) setJob(latest)
          })
          .catch(() => setError('진행 상태를 불러오지 못했습니다. 다시 열어 확인해 주세요.'))
          .finally(() => { if (current) next() })
      }, pollDelay(Date.now() - started))
    }
    next()
    return () => { current = false; clearTimeout(timer) }
  }, [job?.id, job?.status, moving, !!job && isSettling(job)])

  // 끝난 작업의 결과를 처음 본 시점을 남긴다. 결과를 보지 않으면 남지 않으므로 정확한 완료 수는 서버 지표로 센다.
  // 중단한 직후에는 들어간 곡 수가 바뀔 수 있어 확인이 끝난 뒤에 남긴다.
  const settling = !!job && isSettling(job)
  useEffect(() => {
    if (!job || isRunning(job) || moving || settling) return
    const { id, kind, status, data: { items } } = job
    const count = (...states: string[]) => items.filter((i) => states.includes(i.state)).length
    if (kind === 'MATCH') void trackOnce(`${id}:${status}`, 'review_viewed', { status, tracks: items.length, found: items.filter((i) => i.videoId).length })
    else void trackOnce(`${id}:${status}`, 'transfer_result_viewed', { status, added: count('ADDED'), failed: count('FAILED', 'UNCONFIRMED') })
  }, [job?.id, job?.status, moving, settling])

  // 확인 화면을 다시 열어도 사용자가 바꾼 선택이 남도록 저장해 둔다.
  useEffect(() => {
    if (!job || job.kind !== 'MATCH') return
    void chrome.storage.local.get('muma_choices_v2').then((saved) => {
      if (saved.muma_choices_v2?.jobId !== job.id) return
      setReviewed(saved.muma_choices_v2.reviewed ?? [])
      setChoices((previous) => ({ ...saved.muma_choices_v2.values, ...previous }))
    })
  }, [job?.id, job?.status])

  const choose = (next: Record<string, string>, reviewedKey?: string) => {
    const nextReviewed = reviewedKey && !reviewed.includes(reviewedKey) ? [...reviewed, reviewedKey] : reviewed
    setChoices(next)
    setReviewed(nextReviewed)
    void chrome.storage.local.set({ muma_choices_v2: { jobId: job?.id, values: next, reviewed: nextReviewed } })
  }

  const select = (next: Selection) => {
    setSelected(next)
    void chrome.storage.local.set({ muma_draft_v2: { extracted, selected: next } })
  }

  const extract = async (platform: SourcePlatform) => {
    setExtracting(true)
    setJob(undefined)
    try {
      const status = await chrome.runtime.sendMessage({ type: 'MUMA_IMPORT_START', platform })
      if (!status?.importing) throw new Error('잠시 후 다시 가져와 주세요.')
    } catch (error) {
      setExtracting(false)
      throw error
    }
  }

  const loadSongs = async (draft: Draft, pending: Playlist[]): Promise<Draft> => {
    if (pending.length === 0) return draft
    const response: { ok: true; playlists: Playlist[] } | { ok: false; error: string } | undefined =
      await chrome.runtime.sendMessage({
        type: 'MUMA_PLAYLIST_SONGS', platform: pending[0].platform ?? 'MELON', playlists: pending,
      })
    if (!response?.ok) throw new Error(response?.error ?? '곡을 불러오지 못했어요. 다시 시도해 주세요.')
    const next = {
      extracted: { ...draft.extracted, playlists: withSongs(draft.extracted.playlists, response.playlists) },
      selected: withSongSelection(draft.selected, response.playlists),
    }
    await chrome.storage.local.set({ muma_draft_v2: next })
    setExtracted(next.extracted)
    setSelected(next.selected)
    return next
  }

  /** 불러오려 했지만 읽지 못한 목록 */
  const unreadOf = (draft: Draft, pending: Playlist[]) =>
    draft.extracted.playlists.filter((p) => needsSongs(p) && pending.some(({ seq }) => seq === p.seq))

  const selectedTracks = ({ extracted, selected }: Draft) => extracted.playlists
    .flatMap((p) => p.songs.map((s, i) => ({
      playlistId: p.seq,
      playlistTitle: p.title,
      position: i + 1,
      songId: s.songId,
      platform: p.platform ?? 'MELON',
      title: s.title,
      artists: s.artist,
      album: s.album,
      ...(s.durationSeconds !== undefined ? { durationSeconds: s.durationSeconds } : {}),
      // 서버가 곡의 썸네일로 쓸 앨범 표지를 찾는 데 쓴다.
      ...(s.albumId && /^\d+$/.test(s.albumId) ? { albumId: s.albumId } : {}),
      ...(s.coverUrl ? { coverUrl: s.coverUrl } : {}),
    })))
    .filter((s) => selected[itemKey(s)])

  // 확인 후 이전: 검색만 하고, 끝나면 확인 화면에서 곡을 고른다.
  const search = async () => {
    if (!extracted) return
    const pending = extracted.playlists.filter((playlist) => playlist.pendingSongs && selected[pendingPlaylistKey(playlist)])
    const draft = await loadSongs({ extracted, selected }, pending)
    const tracks = selectedTracks(draft)
    const unread = unreadOf(draft, pending)
    if (unread.length > 0) {
      const reason = `${quoteTitles(unread)} 목록의 곡을 읽지 못했어요.`
      if (tracks.length === 0) throw new Error(`${reason} 잠시 후 다시 시도하거나 다른 플레이리스트를 선택해 주세요.`)
      if (!confirm(`${reason}\n\n이 목록을 빼고 나머지 ${tracks.length.toLocaleString()}곡을 찾을까요?`)) return
    }
    if (tracks.length === 0) throw new Error('옮길 곡이 없어요. 다른 플레이리스트를 선택해 주세요.')
    const tooLong = draft.extracted.playlists.filter((p) => songKeys(p).filter(({ key }) => draft.selected[key]).length > MAX_PLAYLIST_TRACKS)
    if (tooLong.length > 0) {
      throw new Error(`플레이리스트 하나에서 ${MAX_PLAYLIST_TRACKS.toLocaleString()}곡까지 옮길 수 있어요. ${quoteTitles(tooLong)}에서 고른 곡을 줄여 주세요.`)
    }
    if (tracks.length > MAX_TRACKS) {
      throw new Error(`한 번에 모두 ${MAX_TRACKS.toLocaleString()}곡까지 옮길 수 있어요. 지금 ${tracks.length.toLocaleString()}곡을 골랐어요. 플레이리스트를 나눠서 옮겨 주세요.`)
    }
    setChoices({})
    setReviewed([])
    setJob(await createJob('/matches', { tracks }))
    setExtracted(undefined)
    await chrome.storage.local.remove(['muma_draft_v2', 'muma_songs_v2'])
  }

  const connectYoutube = async (next?: AfterConnect) => {
    const started = await google('youtube', next)
    setYoutubeMissing(false)
    return started
  }

  const transfer = async () => {
    const selections = job!.data.items.map((i) => {
      const key = itemKey(i.source)
      const videoId = choices[key] ?? defaultChoice(i)
      return { key, videoId: videoId || null, skip: !videoId, reviewed: reviewed.includes(key) }
    })
    setJob(await connectYoutube({ type: 'transfer', body: { matchId: job!.id, selections } }))
  }

  const update = async (action: 'cancel' | 'resume') => {
    const jobId = job!.id
    if (action === 'cancel') {
      setJob(await api<Job>(`/transfers/${jobId}/cancel`, 'POST'))
      return
    }
    const next = await connectYoutube({ type: 'action', jobId, action })
    if (!next) throw new Error('이전 작업의 응답을 받지 못했어요. 다시 시도해 주세요.')
    setJob(next)
  }

  const openHistory = async () => {
    setHistory([...(await fetchSummaries('TRANSFER')), ...(await fetchSummaries('MATCH'))])
    setView('history')
  }

  const openJob = async ({ kind, id }: JobSummary) => {
    const next = await fetchJob(kind, id)
    setChoices({})
    setReviewed([])
    setJob(next)
    setView('flow')
    void chrome.storage.local.set({ muma_active_v2: { id: next.id, kind: next.kind } })
  }

  const signOut = async () => {
    await chrome.storage.local.remove(SESSION_STORAGE_KEYS)
    setSigned(false)
    setJob(undefined)
    setExtracted(undefined)
    setView('flow')
  }

  const runningTransfers = async () => (await fetchSummaries('TRANSFER')).filter(isRunning)

  /** 이전 중이면 끊긴다고 알리고 계속할지 묻는다. */
  const confirmInterrupt = async (action: string) =>
    (await runningTransfers()).length === 0 ||
    confirm(`플레이리스트를 옮기는 중이에요. ${action} 이전이 중간에 멈춰요. 계속할까요?\n\n멈춘 이전은 YouTube를 다시 연결한 뒤 최근 내역에서 이어갈 수 있어요.`)

  const goHome = () => setView('home')

  const renderSelect = (result: ExtractResult) => {
    const playlists = result.playlists
    const chosenSongs = new Set(playlists.flatMap((p) => songKeys(p).filter(({ key }) => selected[key]).map(({ songId }) => songSelectionKey(p.seq, songId))))
    const chosenPlaylists = new Set(playlists.filter((p) => selectionKeys(p).some((key) => selected[key])).map((p) => p.seq))
    const mark = (keys: string[], value: boolean) => select({ ...selected, ...Object.fromEntries(keys.map((key) => [key, value])) })
    // 고른 목록의 곡을 아직 읽는 중이면 기다린다.
    const waiting = loadingSongs && playlists.some((p) => needsSongs(p) && selected[pendingPlaylistKey(p)])
    const ready = playlists.filter((p) => !needsSongs(p)).length
    return (
      <SelectScreen
        playlists={playlists}
        selectedPlaylists={chosenPlaylists}
        selectedSongs={chosenSongs}
        canProceed={!busy && !waiting && chosenPlaylists.size > 0}
        busy={busy}
        loadingSongs={loadingSongs}
        onLoadSongs={(playlist) => void run(async () => {
          const draft = await loadSongs({ extracted: result, selected }, [playlist])
          if (unreadOf(draft, [playlist]).length > 0) throw new Error(`${quoteTitles([playlist])} 목록의 곡을 읽지 못했어요. 잠시 후 다시 시도해 주세요.`)
        })}
        onToggleAllPlaylists={() => mark(playlists.flatMap(selectionKeys), playlists.some((p) => (p.pendingSongs ? p.pendingSongs.expectedCount !== 0 : p.songs.length > 0) && !chosenPlaylists.has(p.seq)))}
        onToggleSong={(seq, songId) => {
          const keys = songKeys(playlists.find((p) => p.seq === seq)!).filter((s) => s.songId === songId).map(({ key }) => key)
          mark(keys, !chosenSongs.has(songSelectionKey(seq, songId)))
        }}
        onToggleAllSongs={(p) => {
          const keys = selectionKeys(p)
          mark(keys, !keys.every((key) => selected[key]))
        }}
        onBack={() => { if (!running.current) goHome() }}
        nextLabel={busy ? '준비 중…' : waiting ? `곡 불러오는 중 ${ready}/${playlists.length}` : '곡 찾기'}
        onNext={() => void run(search)}
      />
    )
  }

  const renderJob = (current: Job) => {
    const items = current.data.items
    const matching = current.kind === 'MATCH'
    if (isRunning(current) || moving) {
      const waiting = items.filter((i) => ['PENDING', 'INTENT'].includes(i.state)).length
      const total = matching ? items.length : items.filter((i) => i.state !== 'SKIPPED').length
      const done = matching ? total - waiting : items.filter((i) => i.state === 'ADDED').length
      return (
        <MatchingScreen
          onBack={goHome}
          platform="ytmusic"
          playlistCount={new Set(items.map((i) => i.source.playlistId)).size}
          totalSongs={total}
          matchedCount={done}
          processingCount={waiting}
          progress={total ? ((total - waiting) / total) * 100 : 0}
          title={matching ? 'YouTube Music에서 찾는 중이에요' : 'YouTube Music으로 옮기는 중이에요'}
          subtitle={matching ? '선택한 곡과 같은 노래를 검색하고 있어요.' : '플레이리스트에 곡을 추가하고 있어요.'}
          doneLabel={matching ? '검색 완료' : '추가 완료'}
          found={matching ? items.filter((i) => i.videoId && i.state !== 'PENDING') : undefined}
          footer={!matching && <PrimaryButton variant="outline" disabled={busy} onClick={() => void run(() => update('cancel'))}>이전 중단</PrimaryButton>}
        />
      )
    }
    if (!matching) {
      return (
        <ResultScreen
          job={current}
          statusLabel={labels[current.status] ?? current.status}
          busy={busy}
          onBack={goHome}
          onAction={(action) => void run(() => update(action))}
        />
      )
    }
    if (current.status !== 'COMPLETED') {
      return (
        <ScreenLayout onBack={goHome}>
          <ScreenHeader title="검색을 마치지 못했어요" subtitle={labels[current.status] ?? current.status} />
        </ScreenLayout>
      )
    }
    return (
      <CandidateScreen
        key={current.id}
        items={items}
        choices={choices}
        busy={busy}
        onBack={goHome}
        onChoose={choose}
        onRetry={() => void run(async () => setJob(await api<Job>(`/matches/${current.id}/retry`, 'POST')))}
        onTransfer={() => void run(transfer)}
      />
    )
  }

  const renderScreen = () => {
    if (consented === false) {
      return <ConsentScreen busy={busy} onAgree={() => void run(async () => { await recordConsent(); await enableAnalytics(); setConsented(true) })} />
    }
    if (unreachable) {
      return (
        <ScreenLayout>
          <ScreenHeader title="서버에 연결하지 못했어요" subtitle="로그인과 작업 내역은 그대로예요. 잠시 후 다시 시도해 주세요." />
          <div className="flex-1" />
          <PrimaryButton disabled={busy} onClick={() => void run(load)}>{busy ? '연결 중' : '다시 시도'}</PrimaryButton>
        </ScreenLayout>
      )
    }
    if (!signed) {
      return (
        <MainScreen
          label={checking ? '로그인 확인 중' : busy ? 'Google 연결 중' : 'Google로 시작하기'}
          disabled={checking || busy}
          onStart={() => void run(async () => { await google('login'); await load() })}
        />
      )
    }
    if (extracting) {
      return (
        <ScreenLayout>
          <ScreenHeader title="플레이리스트를 불러오는 중이에요" subtitle="음악 서비스 계정에 저장된 플레이리스트를 확인하고 있어요." />
          <div className="flex flex-1 items-center justify-center"><VinylMatching /></div>
        </ScreenLayout>
      )
    }
    if (view === 'history') return <HistoryScreen jobs={history} labels={labels} onBack={goHome} onOpen={(summary) => void run(() => openJob(summary))} />
    if (view === 'account') {
      return (
        <AccountScreen
          busy={busy}
          onBack={goHome}
          onDisconnect={() => void run(async () => {
            if (!await confirmInterrupt('YouTube 연결을 해제하면')) return
            await api('/auth/google/disconnect', 'POST')
            setYoutubeMissing(true)
            setError('YouTube 연결을 해제했어요. 첫 화면에서 다시 연결할 수 있어요.')
          })}
          onLogout={() => void run(async () => {
            if (!await confirmInterrupt('로그아웃하면')) return
            await api('/auth/logout', 'POST')
            await signOut()
          })}
          onDelete={() => void run(async () => {
            const running = await runningTransfers()
            const warning = running.length > 0 ? '플레이리스트를 옮기는 중이에요. 계정을 삭제하면 이전이 중단되고 이어갈 수 없어요.\n\n' : ''
            if (!confirm(`${warning}muma 계정과 이전 내역을 삭제할까요? Google에 생성된 목록은 유지됩니다.`)) return
            // 그사이 끝난 이전은 중단할 수 없지만 삭제에는 문제가 없다.
            for (const { id } of running) await api(`/transfers/${id}/cancel`, 'POST').catch(() => {})
            await api('/me', 'DELETE')
            await signOut()
          })}
        />
      )
    }
    if (view === 'flow' && job) return renderJob(job)
    if (view === 'flow' && extracted) return renderSelect(extracted)
    return (
      <HomeScreen
        busy={busy}
        onResume={job || extracted ? () => setView('flow') : undefined}
        onConnect={youtubeMissing ? () => void run(async () => { await connectYoutube() }) : undefined}
        onExtract={(platform) => void run(() => extract(platform))}
        onHistory={() => void run(openHistory)}
        onAccount={() => setView('account')}
      />
    )
  }

  // 곡명이나 플레이리스트 이름이 나올 수 있는 화면에서는 자동 수집이 누른 곳의 글자를 보내지 않게 한다.
  const maskText = !(signed && !extracting && (view === 'home' || view === 'account'))
  return (
    <main
      data-amp-mask={maskText ? '' : undefined}
      data-amp-mask-attributes="aria-label,title,alt,href"
      className="relative w-[var(--size-popup-width)]"
    >
      {renderScreen()}
      {error && (
        <div role="alert" className="absolute inset-x-[var(--spacing-20)] top-[var(--spacing-20)] flex items-center gap-[var(--spacing-12)] rounded-[var(--radius-12)] bg-[var(--color-brand-secondary)] px-[var(--spacing-16)] py-[var(--spacing-12)] text-body-small-bold text-[var(--color-text-primary)]">
          <span className="flex-1">{error}</span>
          <button onClick={() => setError('')} className="shrink-0 cursor-pointer border-none bg-transparent p-0 text-body-small-bold underline">닫기</button>
        </div>
      )}
    </main>
  )
}
