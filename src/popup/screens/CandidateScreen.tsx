import { useEffect, useState } from 'react'
import { api, defaultChoice, itemKey, platformPrefix, songKey, type Item, type Job } from '../../service/client'
import { PrimaryButton, CheckCircle, ScreenLayout, ScreenHeader } from '../../components/ui'

interface CandidateScreenProps {
  items: Item[]
  /** 사용자가 바꾼 곡별 선택. 빈 문자열은 이번 이전에서 제외한다는 뜻이고, 없으면 기본 선택을 따른다 */
  choices: Record<string, string>
  busy: boolean
  onBack: () => void
  /** reviewedKey는 사용자가 후보를 직접 고른 곡이다 */
  onChoose: (next: Record<string, string>, reviewedKey: string) => void
  onRetry: () => void
  onTransfer: () => void
}

const PAGE_SIZE = 30
const TOP_CANDIDATES = 2

function ChoiceRow({ title, detail, selected, recommended, onSelect }: {
  title: string; detail: string; selected: boolean; recommended?: boolean; onSelect: () => void
}) {
  return (
    <button
      aria-pressed={selected}
      onClick={onSelect}
      className="flex cursor-pointer items-center gap-[var(--spacing-8)] border-none bg-transparent p-0 text-left"
    >
      <CheckCircle checked={selected} />
      <span className="flex min-w-0 flex-col">
        <span className="flex items-start gap-[var(--spacing-8)]">
          <span className="min-w-0 break-words text-body-small-bold text-[var(--color-text-inverse)]">{title}</span>
          {recommended && <span className="shrink-0 glass rounded-[var(--radius-full)] border border-[rgba(255,111,33,0.5)] bg-[rgba(255,111,33,0.2)] px-[var(--spacing-8)] text-caption text-[var(--color-brand-secondary)]">추천</span>}
        </span>
        <span className="break-words text-caption text-[var(--color-text-inverse-2)]">{detail}</span>
      </span>
    </button>
  )
}

function TrackCard({ item, choice, onSelect }: {
  item: Item; choice: string; onSelect: (videoId: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const resolved = choice !== ''
  // 서버가 확신한 곡에는 추천 표시를 붙이지 않는다.
  const recommended = item.state === 'REVIEW_REQUIRED' ? item.videoId : undefined
  const candidates = expanded
    ? item.candidates
    : item.candidates.filter((c, i) => i < TOP_CANDIDATES || c.videoId === choice)
  const hidden = item.candidates.length - candidates.length

  return (
    <div className={`shrink-0 overflow-hidden rounded-[var(--radius-12)] border bg-[var(--color-glass)] ${resolved ? 'border-[var(--color-brand-primary)]' : 'border-[var(--color-bg-secondary)]'}`}>
      <div className={`px-[var(--spacing-16)] py-[var(--spacing-8)] ${resolved ? 'bg-[var(--color-brand-primary)]' : 'bg-[var(--color-bg-secondary)]'}`}>
        <p className="m-0 break-words text-body-md-bold text-[var(--color-text-inverse)]">{item.source.title}</p>
        <p className="m-0 break-words text-body-small text-[var(--color-text-inverse)]">{item.source.artists}</p>
      </div>
      <div className="flex flex-col gap-[var(--spacing-12)] p-[var(--spacing-16)]">
        {item.state === 'NOT_FOUND' && <p className="m-0 text-body-small text-[var(--color-text-warning)]">YouTube Music에서 찾지 못했어요.</p>}
        {item.state === 'REVIEW_REQUIRED' && !item.videoId && <p className="m-0 text-body-small text-[var(--color-text-warning)]">꼭 맞는 곡이 없어 제외했어요. 아래에서 고르면 함께 옮겨요.</p>}
        {item.state === 'SEARCH_FAILED' && <p className="m-0 text-body-small text-[var(--color-text-warning)]">검색에 실패했어요. 아래에서 다시 검색할 수 있어요.</p>}
        {candidates.map((c) => (
          <ChoiceRow key={c.videoId} title={c.title} detail={c.artists.map((a) => a.name).join(', ')} selected={choice === c.videoId} recommended={c.videoId === recommended} onSelect={() => onSelect(c.videoId)} />
        ))}
        {hidden > 0 && (
          <button onClick={() => setExpanded(true)} className="cursor-pointer border-none bg-transparent p-0 text-left text-body-small text-[var(--color-brand-secondary)] underline">
            다른 후보 {hidden}개 보기
          </button>
        )}
        <ChoiceRow title="선택 안 함" detail="이 곡은 옮기지 않을게요" selected={choice === ''} onSelect={() => onSelect('')} />
      </div>
    </div>
  )
}

export function CandidateScreen({ items, choices, busy, onBack, onChoose, onRetry, onTransfer }: CandidateScreenProps) {
  // 여러 목록에 있는 같은 곡은 한 번만 확인하고 모든 자리에 같은 선택을 적용한다.
  const copies = new Map<string, Item[]>()
  for (const item of items) copies.set(songKey(item.source), [...(copies.get(songKey(item.source)) ?? []), item])
  const songs = [...copies.values()].map(([first]) => first)
  // 확신이 낮은 추천 곡을 먼저 보여 줘야 바꿀 곡을 찾기 쉽다.
  const found = songs.filter((i) => i.videoId)
  const automatic = [...found.filter((i) => i.state !== 'AUTO_SELECTED'), ...found.filter((i) => i.state === 'AUTO_SELECTED')]
  const missing = songs.filter((i) => !i.videoId)
  const [tab, setTab] = useState<'automatic' | 'missing'>(automatic.length > 0 ? 'automatic' : 'missing')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [previousPlaylists, setPreviousPlaylists] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    let current = true
    void api<Job[]>('/transfers').then((jobs) => {
      const ids = jobs.flatMap((job) => job.data.targets.filter((target) => target.remoteId).map((target) => target.sourceId))
      if (current) setPreviousPlaylists(new Set(ids))
    }).catch(() => {})
    return () => { current = false }
  }, [])

  const choiceOf = (item: Item) => choices[itemKey(item.source)] ?? defaultChoice(item)
  const failed = items.some((i) => i.state === 'SEARCH_FAILED')
  const chosen = items.filter(choiceOf).length
  const repeated = new Map<string, string>()
  for (const item of items) {
    const { source } = item
    const sourceId = platformPrefix(source.platform) + source.playlistId
    if (choiceOf(item) && previousPlaylists.has(sourceId)) repeated.set(sourceId, source.playlistTitle)
  }
  const shown = tab === 'automatic' ? automatic : missing

  function openTab(next: 'automatic' | 'missing') {
    setTab(next)
    setLimit(PAGE_SIZE)
  }

  function choose(item: Item, videoId: string) {
    const same = copies.get(songKey(item.source))!.map((i) => [itemKey(i.source), videoId])
    onChoose({ ...choices, ...Object.fromEntries(same) }, itemKey(item.source))
  }

  return (
    <ScreenLayout onBack={onBack}>
      <ScreenHeader
        title={chosen > 0 ? '옮길 준비가 됐어요' : '옮길 곡이 없어요'}
        subtitle={chosen > 0 ? `${chosen}곡을 비공개 목록으로 옮길게요.` : '아래에서 곡을 고르면 옮길 수 있어요.'}
      />

      <div className="flex shrink-0 gap-[var(--spacing-8)]">
        {([['automatic', '자동 선택', automatic.length], ['missing', '찾지 못한 곡', missing.length]] as const).map(([id, label, count]) => (
          <button
            key={id}
            aria-pressed={tab === id}
            onClick={() => openTab(id)}
            className={`flex-1 cursor-pointer rounded-[var(--radius-12)] border py-[var(--spacing-8)] text-body-small-bold text-[var(--color-text-inverse)] ${
              tab === id ? 'border-[var(--color-brand-primary)] bg-[var(--color-bg-secondary)]' : 'border-[var(--color-bg-secondary)] bg-transparent'
            }`}
          >
            {label} {count}곡
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-[var(--spacing-12)] overflow-y-auto">
        {shown.slice(0, limit).map((item) => (
          <TrackCard key={itemKey(item.source)} item={item} choice={choiceOf(item)} onSelect={(videoId) => choose(item, videoId)} />
        ))}
        {shown.length > limit && (
          <PrimaryButton variant="outline" onClick={() => setLimit(limit + PAGE_SIZE)}>
            {shown.length - limit}곡 더 보기
          </PrimaryButton>
        )}
      </div>

      <div className="flex shrink-0 flex-col gap-[var(--spacing-8)]">
        {failed && <PrimaryButton variant="outline" disabled={busy} onClick={onRetry}>실패한 곡 다시 검색</PrimaryButton>}
        {repeated.size > 0 && (
          <p role="status" className="m-0 text-body-small text-[var(--color-text-warning)]">
            {Array.from(repeated.values()).map((title) => `‘${title}’`).join(', ')}의 이전 기록이 있어요.
            {' '}다시 옮기면 YouTube Music에 새 비공개 목록이 만들어져요.
          </p>
        )}
        <PrimaryButton disabled={busy || chosen === 0} onClick={onTransfer}>
          <img src="/assets/icon-ytmusic.svg" alt="" className="size-5" />
          YouTube Music으로 옮기기
        </PrimaryButton>
      </div>
    </ScreenLayout>
  )
}
