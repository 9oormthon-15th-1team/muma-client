import type { JobSummary } from '../../service/client'
import { ScreenLayout, ScreenHeader, IconPlaylist, IconSong } from '../../components/ui'

interface HistoryScreenProps {
  jobs: JobSummary[]
  labels: Record<string, string>
  onBack: () => void
  onOpen: (job: JobSummary) => void
}

export function HistoryScreen({ jobs, labels, onBack, onOpen }: HistoryScreenProps) {
  return (
    <ScreenLayout onBack={onBack} scrollable>
      <ScreenHeader title="최근 내역" subtitle="최근 30일 동안의 작업을 보관해요." />
      {jobs.length === 0 && <p className="m-0 text-body-small text-[var(--color-text-inverse-2)]">아직 작업 내역이 없어요.</p>}
      <div className="flex flex-col gap-[var(--spacing-12)]">
        {jobs.map((job) => (
          <button
            key={job.id}
            onClick={() => onOpen(job)}
            className="flex cursor-pointer items-center gap-[var(--spacing-12)] rounded-[var(--radius-12)] border border-[var(--color-bg-secondary)] bg-[var(--color-glass)] p-[var(--spacing-16)] text-left"
          >
            {job.kind === 'MATCH' ? <IconSong /> : <IconPlaylist />}
            <span className="flex flex-1 flex-col">
              <span className="text-body-small-bold text-[var(--color-text-inverse)]">
                {job.kind === 'MATCH' ? '검색' : '이전'} · {job.tracks}곡
              </span>
              <span className="text-caption text-[var(--color-text-inverse-2)]">{new Date(job.createdAt).toLocaleString()}</span>
            </span>
            <span className="text-caption-bold text-[var(--color-brand-secondary)]">{labels[job.status] ?? job.status}</span>
          </button>
        ))}
      </div>
    </ScreenLayout>
  )
}
