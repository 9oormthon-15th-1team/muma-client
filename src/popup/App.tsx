import { useEffect, useRef, useState } from 'react'
import { api, createJob, google, isRunning, itemKey, recoverPending, type Job } from '../service/client'
import { pendingPlaylistKey, songKeys, songSelectionKey } from '../lib/playlistPreview'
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

const FAST_POLL_MS = 500
const POLL_MS = 2000
const FAST_POLL_PERIOD_MS = 15_000
// 찾은 곡이 바로 보이도록 처음에는 자주 확인한다. 계속 자주 확인하면 서버의 시간당 요청 한도를 넘으므로 곧 간격을 늘린다.
const pollDelay = (elapsed: number) => (elapsed < FAST_POLL_PERIOD_MS ? FAST_POLL_MS : POLL_MS)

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
  UNAUTHORIZED: '로그인이 만료됐어요. 다시 로그인해 주세요.',
  RECONNECT_REQUIRED: 'Google 연결이 끊겼어요. 옮기기를 다시 눌러 주세요.',
  CHANNEL_MISMATCH: '이전을 시작할 때 사용한 YouTube 채널로 연결해 주세요.',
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

const jobPath = (kind: string, id: string) => `/${kind === 'MATCH' ? 'matches' : 'transfers'}/${id}`

export function App() {
  const [checking, setChecking] = useState(true)
  // 이용약관과 개인정보처리방침에 동의했는지. 확인하기 전에는 undefined다
  const [consented, setConsented] = useState<boolean>()
  const [signed, setSigned] = useState(false)
  const [busy, setBusy] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [error, setError] = useState('')
  const [view, setView] = useState<View>('flow')
  const [extracted, setExtracted] = useState<ExtractResult>()
  const [selected, setSelected] = useState<Selection>({})
  const [job, setJob] = useState<Job>()
  // 검색이 끝나면 백그라운드가 이어서 이전할 검색 작업
  const [movingId, setMovingId] = useState<string>()
  // 확인 화면에서 곡별로 고른 영상. 빈 문자열은 이번 이전에서 제외한다는 뜻이다
  const [choices, setChoices] = useState<Record<string, string>>({})
  // 사용자가 후보를 직접 고른 곡. 이 선택만 다른 사용자와 나누는 곡 연결에 반영된다
  const [reviewed, setReviewed] = useState<string[]>([])
  const [history, setHistory] = useState<Job[]>([])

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
      const message = e instanceof Error ? e.message : '처리하지 못했습니다.'
      setError(messages[message] ?? message)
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
    await api('/me')
    setSigned(true)
    const status = await chrome.runtime.sendMessage({ type: 'MUMA_IMPORT_STATUS' })
    if (status?.importing) {
      setExtracting(true)
      return
    }
    const pending = await recoverPending()
    const saved = await chrome.storage.local.get(['muma_active_v2', 'muma_draft_v2', 'muma_move_v2'])
    setMovingId(saved.muma_move_v2?.matchId)
    if (pending) {
      setJob(pending)
      return
    }
    if (saved.muma_active_v2) setJob(await api<Job>(jobPath(saved.muma_active_v2.kind, saved.muma_active_v2.id)))
    if (saved.muma_draft_v2) {
      setExtracted(saved.muma_draft_v2.extracted)
      setSelected(saved.muma_draft_v2.selected)
    }
  }

  useEffect(() => {
    void hasConsented().then(setConsented)
    void load().catch(() => {}).finally(() => setChecking(false))
  }, [])

  // 백그라운드가 이전을 접수하거나 가져오기를 마치면, 열려 있는 팝업의 화면을 바꾼다.
  useEffect(() => {
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (changes.muma_move_v2) setMovingId(changes.muma_move_v2.newValue?.matchId)
      const active = changes.muma_active_v2?.newValue
      if (active?.kind === 'TRANSFER') void api<Job>(jobPath(active.kind, active.id)).then((next) => { setJob(next); setView('flow') }).catch(() => {})
      const draft = changes.muma_draft_v2
      if (draft?.newValue && draft.newValue.extracted.extractedAt !== draft.oldValue?.extracted.extractedAt) {
        setExtracted(draft.newValue.extracted)
        setSelected(draft.newValue.selected)
        setJob(undefined)
        setView('flow')
        setExtracting(false)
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
    if (!job || !(isRunning(job) || moving)) return
    let current = true
    let timer: ReturnType<typeof setTimeout>
    const started = Date.now()
    const next = () => {
      timer = setTimeout(() => {
        void api<Job>(jobPath(job.kind, job.id))
          .then((latest) => { if (current) setJob(latest) })
          .catch(() => setError('진행 상태를 불러오지 못했습니다. 다시 열어 확인해 주세요.'))
          .finally(() => { if (current) next() })
      }, pollDelay(Date.now() - started))
    }
    next()
    return () => { current = false; clearTimeout(timer) }
  }, [job?.id, job?.status, moving])

  // 확인 화면을 다시 열어도 고르던 곡이 남도록 저장해 둔다. 자동 선택된 곡은 미리 골라 둔다.
  useEffect(() => {
    if (!job || job.kind !== 'MATCH') return
    void chrome.storage.local.get('muma_choices_v2').then((saved) => {
      const mine = saved.muma_choices_v2?.jobId === job.id
      if (mine) setReviewed(saved.muma_choices_v2.reviewed ?? [])
      setChoices((previous) => {
        const next = { ...(mine ? saved.muma_choices_v2.values : {}), ...previous }
        for (const item of job.data.items) {
          if (!(itemKey(item.source) in next) && item.state === 'AUTO_SELECTED') next[itemKey(item.source)] = item.videoId ?? ''
        }
        return next
      })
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
    const loaded = new Map(response.playlists.map((playlist) => [playlist.seq, playlist]))
    const nextSelected = { ...draft.selected }
    const playlists = draft.extracted.playlists.map((playlist) => {
      const full = loaded.get(playlist.seq)
      if (!full) return playlist
      const key = pendingPlaylistKey(playlist)
      for (const song of songKeys(full)) nextSelected[song.key] = Boolean(nextSelected[key])
      delete nextSelected[key]
      return full
    })
    const next = { extracted: { ...draft.extracted, playlists }, selected: nextSelected }
    await chrome.storage.local.set({ muma_draft_v2: next })
    setExtracted(next.extracted)
    setSelected(next.selected)
    return next
  }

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
    })))
    .filter((s) => selected[itemKey(s)])

  // 확인 후 이전: 검색만 하고, 끝나면 확인 화면에서 곡을 고른다.
  const search = async () => {
    if (!extracted) return
    const pending = extracted.playlists.filter((playlist) => playlist.pendingSongs && selected[pendingPlaylistKey(playlist)])
    const draft = await loadSongs({ extracted, selected }, pending)
    const tracks = selectedTracks(draft)
    if (tracks.length === 0) throw new Error('옮길 곡이 없어요. 다른 플레이리스트를 선택해 주세요.')
    setChoices({})
    setReviewed([])
    setJob(await createJob('/matches', { tracks }))
    setExtracted(undefined)
    await chrome.storage.local.remove('muma_draft_v2')
  }

  const transfer = async () => {
    const selections = job!.data.items.map((i) => {
      const key = itemKey(i.source)
      return { key, videoId: choices[key] || null, skip: !choices[key], reviewed: reviewed.includes(key) }
    })
    setJob(await google('youtube', { type: 'transfer', body: { matchId: job!.id, selections } }))
  }

  const update = async (action: 'cancel' | 'resume') => {
    const jobId = job!.id
    if (action === 'cancel') {
      setJob(await api<Job>(`/transfers/${jobId}/cancel`, 'POST'))
      return
    }
    const next = await google('youtube', { type: 'action', jobId, action })
    if (!next) throw new Error('이전 작업의 응답을 받지 못했어요. 다시 시도해 주세요.')
    setJob(next)
  }

  const openHistory = async () => {
    setHistory([...(await api<Job[]>('/transfers')), ...(await api<Job[]>('/matches'))])
    setView('history')
  }

  const openJob = (next: Job) => {
    setChoices({})
    setReviewed([])
    setJob(next)
    setView('flow')
    void chrome.storage.local.set({ muma_active_v2: { id: next.id, kind: next.kind } })
  }

  const signOut = async () => {
    await chrome.storage.local.clear()
    setSigned(false)
    setJob(undefined)
    setExtracted(undefined)
    setView('flow')
  }

  const goHome = () => setView('home')

  const renderSelect = (result: ExtractResult) => {
    const playlists = result.playlists
    const chosenSongs = new Set(playlists.flatMap((p) => songKeys(p).filter(({ key }) => selected[key]).map(({ songId }) => songSelectionKey(p.seq, songId))))
    const chosenPlaylists = new Set(playlists.filter((p) => selectionKeys(p).some((key) => selected[key])).map((p) => p.seq))
    const mark = (keys: string[], value: boolean) => select({ ...selected, ...Object.fromEntries(keys.map((key) => [key, value])) })
    return (
      <SelectScreen
        playlists={playlists}
        selectedPlaylists={chosenPlaylists}
        selectedSongs={chosenSongs}
        canProceed={!busy && chosenPlaylists.size > 0}
        busy={busy}
        onLoadSongs={(playlist) => void run(async () => { await loadSongs({ extracted: result, selected }, [playlist]) })}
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
        nextLabel={busy ? '준비 중…' : '곡 찾기'}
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
          subtitle={matching ? '선택한 곡과 같은 노래를 검색하고 있어요.' : '비공개 플레이리스트에 곡을 추가하고 있어요.'}
          doneLabel={matching ? '검색 완료' : '추가 완료'}
          notice="창을 닫아도 계속 진행돼요"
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
      return <ConsentScreen busy={busy} onAgree={() => void run(async () => { await recordConsent(); setConsented(true) })} />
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
          <p className="animate-blink loading-dots m-0 text-center text-body text-[var(--color-text-inverse-2)]">창을 닫아도 계속 진행돼요</p>
        </ScreenLayout>
      )
    }
    if (view === 'history') return <HistoryScreen jobs={history} labels={labels} onBack={goHome} onOpen={openJob} />
    if (view === 'account') {
      return (
        <AccountScreen
          busy={busy}
          onBack={goHome}
          onDisconnect={() => void run(async () => { await api('/auth/google/disconnect', 'POST') })}
          onLogout={() => void run(async () => { await api('/auth/logout', 'POST'); await signOut() })}
          onDelete={() => void run(async () => {
            if (!confirm('muma 계정과 이전 내역을 삭제할까요? Google에 생성된 목록은 유지됩니다.')) return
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
        onExtract={(platform) => void run(() => extract(platform))}
        onHistory={() => void run(openHistory)}
        onAccount={() => setView('account')}
      />
    )
  }

  return (
    <main className="relative w-[var(--size-popup-width)]">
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
