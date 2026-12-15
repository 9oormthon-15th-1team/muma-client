import type { Job } from '../../service/client'
import { PrimaryButton, ScreenLayout, ScreenHeader, StatCard, IconPlaylist, IconSong, IconExternalLink } from '../../components/ui'
import { VinylTurntable } from './CompleteScreen'

interface ResultScreenProps {
  job: Job
  statusLabel: string
  busy: boolean
  onBack: () => void
  onAction: (action: 'resume' | 'reconcile' | 'cancel') => void
}

const guides: Record<string, string> = {
  PARTIAL: '일부 곡을 옮기지 못했어요.',
  RECONNECT_REQUIRED: 'Google을 다시 연결하면 이어서 옮길 수 있어요.',
  QUOTA_PAUSED: '내일 다시 이어서 옮길 수 있어요.',
  RECONCILE_REQUIRED: '성공 여부가 불명확한 요청이 있어요. 실제 목록을 확인한 뒤에만 이어갈게요.',
  CANCELLED: '이전을 중단했어요. 이미 옮긴 곡은 그대로 남아 있어요.',
  FAILED: '이전을 마치지 못했어요.',
}

export function ResultScreen({ job, statusLabel, busy, onBack, onAction }: ResultScreenProps) {
  const count = (state: string) => job.data.items.filter((i) => i.state === state).length
  const failed = job.data.items.filter((i) => i.state === 'FAILED')
  // SKIPPED는 YouTube Music에서 같은 곡을 찾지 못해 제외한 곡이다.
  const missed = job.data.items.filter((i) => ['FAILED', 'SKIPPED'].includes(i.state))
  const playlists = job.data.targets.filter((t) => t.remoteId)
  const completed = job.status === 'COMPLETED'

  return (
    <ScreenLayout onBack={onBack} scrollable>
      <ScreenHeader
        title={completed ? '성공적으로 옮겼어요' : statusLabel}
        subtitle={`실제 추가 ${count('ADDED')}곡 · 실패 ${failed.length}곡 · 찾지 못함 ${count('SKIPPED')}곡`}
      />

      {completed && (
        <div className="flex w-full shrink-0 justify-center">
          <VinylTurntable />
        </div>
      )}
      {guides[job.status] && <p className="m-0 shrink-0 text-body-small text-[var(--color-text-warning)]">{guides[job.status]}</p>}

      <div className="flex w-full shrink-0 gap-[var(--spacing-16)]">
        <StatCard label="옮긴 플레이리스트" value={`${playlists.length}개`} accent icon={<IconPlaylist />} />
        <StatCard label="옮긴 곡" value={`${count('ADDED')}곡`} accent icon={<IconSong />} />
      </div>

      {playlists.map((t) => (
        <a
          key={t.sourceId}
          href={`https://music.youtube.com/playlist?list=${encodeURIComponent(t.remoteId!)}`}
          target="_blank"
          rel="noreferrer"
          className="glass flex shrink-0 items-center gap-[var(--spacing-8)] rounded-[var(--radius-12)] border border-[var(--color-bg-secondary)] bg-[var(--color-glass)] p-[var(--spacing-16)] text-body-md-bold text-[var(--color-text-inverse)] no-underline"
        >
          <img src="/assets/icon-ytmusic.svg" alt="" className="size-5" />
          <span className="min-w-0 flex-1 truncate">{t.title} 열기</span>
          <IconExternalLink />
        </a>
      ))}

      {missed.length > 0 && (
        <div className="flex shrink-0 flex-col gap-[var(--spacing-4)]">
          <p className="m-0 text-body-small-bold text-[var(--color-text-inverse)]">옮기지 못한 곡</p>
          {missed.map((i) => (
            <p key={`${i.source.playlistId}:${i.source.position}`} className="m-0 text-body-small text-[var(--color-text-inverse-2)]">
              {i.source.title} · {i.source.artists}
            </p>
          ))}
        </div>
      )}

      {['RECONNECT_REQUIRED', 'QUOTA_PAUSED', 'PARTIAL'].includes(job.status) && (
        <PrimaryButton disabled={busy} onClick={() => onAction('resume')}>Google 재연결 후 이어가기</PrimaryButton>
      )}
      {job.status === 'RECONCILE_REQUIRED' && (
        <PrimaryButton disabled={busy} onClick={() => onAction('reconcile')}>실제 목록과 대조하기</PrimaryButton>
      )}
      {!['COMPLETED', 'CANCELLED'].includes(job.status) && (
        <PrimaryButton variant="outline" disabled={busy} onClick={() => onAction('cancel')}>이전 중단</PrimaryButton>
      )}
    </ScreenLayout>
  )
}
