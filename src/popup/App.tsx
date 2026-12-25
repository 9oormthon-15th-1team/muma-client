import { useEffect, useRef, useState } from 'react'
import { api, createJob, defaultChoice, isRunning, itemKey, type Job, type JobSummary } from '../service/client'
import { fetchJob, fetchSummaries } from '../service/jobs'
import { needsSongs, pendingPlaylistKey, songKeys, songSelectionKey, withSongs, withSongSelection } from '../lib/playlistPreview'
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
import { trackOnce } from '../lib/analytics'
import { errorText, MAX_PLAYLIST_TRACKS, MAX_TRACKS, STATUS_LABELS } from './messages'
import { isSettling, useJobPolling } from './useJobPolling'
import { useExtensionStorageSync } from './useExtensionStorageSync'
import { useAuthSession, type Draft, type Selection } from './useAuthSession'

type View = 'home' | 'flow' | 'history' | 'account'

const selectionKeys = (playlist: Playlist) => {
  if (!playlist.pendingSongs) return songKeys(playlist).map(({ key }) => key)
  return playlist.pendingSongs.expectedCount === 0 ? [] : [pendingPlaylistKey(playlist)]
}

const quoteTitles = (playlists: Playlist[]) =>
  playlists.slice(0, 3).map((p) => `'${p.title}'`).join(', ') + (playlists.length > 3 ? ` 외 ${playlists.length - 3}개` : '')

export function App() {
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

  const {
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
  } = useAuthSession({
    setError,
    setExtracting,
    setMovingId,
    setJob,
    setExtracted,
    setSelected,
    setLoadingSongs,
    onSignedOut: () => {
      setJob(undefined)
      setExtracted(undefined)
      setView('flow')
    },
  })

  useExtensionStorageSync({
    setMovingId,
    setJob,
    setView,
    setExtracted,
    setSelected,
    setExtracting,
    setLoadingSongs,
    setError,
  })

  const moving = !!job && job.id === movingId
  useJobPolling(job, moving, setJob, setError)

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
          statusLabel={STATUS_LABELS[current.status] ?? current.status}
          busy={busy}
          onBack={goHome}
          onAction={(action) => void run(() => update(action))}
        />
      )
    }
    if (current.status !== 'COMPLETED') {
      return (
        <ScreenLayout onBack={goHome}>
          <ScreenHeader title="검색을 마치지 못했어요" subtitle={STATUS_LABELS[current.status] ?? current.status} />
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
      return <ConsentScreen busy={busy} onAgree={() => void run(agreeConsent)} />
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
          onStart={() => void run(login)}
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
    if (view === 'history') return <HistoryScreen jobs={history} labels={STATUS_LABELS} onBack={goHome} onOpen={(summary) => void run(() => openJob(summary))} />
    if (view === 'account') {
      return (
        <AccountScreen
          busy={busy}
          onBack={goHome}
          onDisconnect={() => void run(disconnectYoutube)}
          onLogout={() => void run(logout)}
          onDelete={() => void run(deleteAccount)}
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
