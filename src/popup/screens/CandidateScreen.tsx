import { useEffect, useState } from 'react'
import { defaultChoice, itemKey, platformPrefix, songKey, UNAVAILABLE_NOTICE, type Item } from '../../service/client'
import { fetchSummaries } from '../../service/jobs'
import { PrimaryButton, CheckCircle, ScreenLayout, ScreenHeader, SongThumbnail } from '../../components/ui'

interface CandidateScreenProps {
  items: Item[]
  /** 사용자가 바꾼 곡별 선택. 빈 문자열은 이번 이전에서 제외한다는 뜻이고, 없으면 기본 선택을 따른다 */
  choices: Record<string, string>
  busy: boolean
  onBack: () => void
  /** reviewedKey는 사용자가 후보를 직접 고른 곡이다. 곡을 빼거나 다시 넣기만 했으면 없다 */
  onChoose: (next: Record<string, string>, reviewedKey?: string) => void
  onRetry: () => void
  onTransfer: () => void
}

const PAGE_SIZE = 30
// 곡마다 처음에 보여 주는 후보 수
const SHOWN_CANDIDATES = 3

function ChoiceRow({ title, detail, selected, recommended, onSelect }: {
  title: string; detail: string; selected: boolean; recommended?: boolean; onSelect: () => void
}) {
  return (
    <button
      aria-pressed={selected}
      onClick={onSelect}
      className="flex cursor-pointer items-center gap-[10px] border-none bg-transparent p-0 text-left"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-start gap-[var(--spacing-8)]">
          <span className={`min-w-0 break-words text-body-small-bold ${selected ? 'text-[var(--color-text-inverse)]' : 'text-[var(--color-text-warning)]'}`}>{title}</span>
          {recommended && <span className="shrink-0 rounded-[var(--radius-full)] bg-[rgba(255,111,33,0.2)] px-[var(--spacing-8)] text-caption text-[var(--color-brand-secondary)]">추천</span>}
        </span>
        <span className="break-words text-caption text-[var(--color-text-inverse-2)]">{detail}</span>
      </span>
      <CheckCircle checked={selected} />
    </button>
  )
}

/** 이전 버튼 바로 위에 떠서 목록을 밀어내지 않는 말풍선. 바로 아래가 이전 버튼일 때만 꼬리로 가리킨다 */
function RepeatBubble({ titles, pointing, onClose }: { titles: string[]; pointing: boolean; onClose: () => void }) {
  return (
    <div role="status" className="absolute inset-x-0 bottom-[calc(100%+var(--spacing-12))] flex items-center gap-[var(--spacing-8)] rounded-[var(--radius-12)] bg-[var(--color-brand-secondary)] py-[var(--spacing-8)] pl-[var(--spacing-16)] pr-[var(--spacing-8)] text-[var(--color-text-primary)] shadow-[0_8px_24px_rgba(0,0,0,0.35)]">
      <div className="min-w-0 flex-1">
        <p className="m-0 flex text-body-small-bold">
          <span className="truncate">‘{titles[0]}</span>
          <span className="shrink-0">’{titles.length > 1 && ` 외 ${titles.length - 1}개`}의 이전 기록이 있어요.</span>
        </p>
        <p className="m-0 text-caption">다시 옮기면 새 플레이리스트가 만들어져요.</p>
      </div>
      <button aria-label="안내 닫기" onClick={onClose} className="flex size-[var(--size-icon-lg)] shrink-0 cursor-pointer items-center justify-center border-none bg-transparent p-0">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M1 1l10 10M11 1L1 11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      {pointing && <span aria-hidden="true" className="absolute -bottom-[5px] left-1/2 size-[12px] -translate-x-1/2 rotate-45 rounded-[2px] bg-[var(--color-brand-secondary)]" />}
    </div>
  )
}

/** 확인이 필요한 곡의 후보 목록. 고른 후보를 다시 누르면 선택을 풀고, 이 곡은 옮기지 않는다. */
function CandidateList({ item, choice, onSelect }: TrackRowProps) {
  const { candidates } = item
  const [all, setAll] = useState(false)
  // 이미 고른 후보가 가려지면 무엇을 골랐는지 알 수 없으므로 모두 보여 준다.
  const chosenHidden = candidates.findIndex((c) => c.videoId === choice) >= SHOWN_CANDIDATES
  const shown = all || chosenHidden ? candidates : candidates.slice(0, SHOWN_CANDIDATES)
  return (
    <div role="group" aria-label={`${item.source.title} 후보`} className="mb-[10px] mt-[3px] flex flex-col gap-[var(--spacing-16)] rounded-[var(--radius-12)] border-[0.2px] border-[rgba(0,0,0,0.2)] bg-[#4c514f] px-[var(--spacing-16)] py-[var(--spacing-12)]">
      {shown.map((c) => (
        <ChoiceRow key={c.videoId} title={c.title} detail={c.artists.map((a) => a.name).join(', ')} selected={choice === c.videoId} recommended={c.videoId === item.videoId} onSelect={() => (choice === c.videoId ? onSelect('') : onSelect(c.videoId, true))} />
      ))}
      {shown.length < candidates.length && (
        <button
          aria-label={`${item.source.title} 후보 ${candidates.length - shown.length}개 더 보기`}
          onClick={() => setAll(true)}
          className="cursor-pointer border-none bg-transparent p-0 text-left text-caption-bold text-[var(--color-brand-secondary)]"
        >
          후보 {candidates.length - shown.length}개 더 보기
        </button>
      )}
    </div>
  )
}

interface TrackRowProps {
  item: Item; choice: string; onSelect: (videoId: string, picked?: boolean) => void
}

function SongLabel({ item, dim, strong }: { item: Item; dim?: boolean; strong?: boolean }) {
  const { source } = item
  const unavailable = item.state === 'UNAVAILABLE'
  return (
    <>
      <SongThumbnail item={item} dim={unavailable} />
      <span className={`flex min-w-0 flex-1 flex-col text-[var(--color-text-inverse-2)] ${dim ? 'opacity-60' : ''}`}>
        <span className={`truncate text-[13px] leading-[20px] font-semibold ${strong ? 'text-[var(--color-text-inverse)]' : ''}`}>{source.title}</span>
        <span className="mt-px truncate text-[12px] leading-[16px] font-normal">{source.artists}</span>
        {unavailable && <span className="mt-px break-words text-[12px] leading-[16px] font-normal text-[var(--color-text-warning)]">{UNAVAILABLE_NOTICE}</span>}
      </span>
    </>
  )
}

/** 서버가 확신한 곡. 확정한 곡으로 보아 후보는 보여 주지 않고, 이번에 옮길지만 정한다. */
function FoundRow({ item, choice, onSelect }: TrackRowProps) {
  const { source } = item
  const chosen = choice !== ''
  return (
    <li className="shrink-0">
      <button
        aria-pressed={chosen}
        onClick={() => onSelect(chosen ? '' : defaultChoice(item))}
        title={`${source.title} · ${source.artists}`}
        className="flex h-[46px] w-full cursor-pointer items-center gap-[var(--spacing-12)] border-none bg-transparent px-[2px] py-0 text-left"
      >
        <SongLabel item={item} dim={!chosen} strong />
        <CheckCircle checked={chosen} />
      </button>
    </li>
  )
}

/** 사용자가 후보를 골라야 하는 곡이거나 후보가 없는 곡. 후보는 늘 펼쳐 둔다. */
function MissingRow({ item, choice, onSelect }: TrackRowProps) {
  const { source, candidates } = item
  const selectable = candidates.length > 0
  return (
    <li className="shrink-0">
      <div title={`${source.title} · ${source.artists}`} className="flex min-h-[46px] items-center gap-[var(--spacing-12)] px-[2px] py-[3px]">
        {/* 뺀 곡은 제목과 가수를 같은 정도로 흐리게 한다. 후보가 없는 곡은 무슨 곡인지 읽어야 하므로 제목만 흐리게 둔다. */}
        <SongLabel item={item} dim={selectable && choice === ''} strong={selectable} />
        {item.state === 'NOT_FOUND' && <span className="shrink-0 text-caption text-[var(--color-text-inverse-2)]">검색 결과 없음</span>}
        {item.state === 'SEARCH_FAILED' && <span className="shrink-0 text-caption text-[var(--color-text-inverse-2)]">검색 실패</span>}
      </div>
      {selectable && <CandidateList item={item} choice={choice} onSelect={onSelect} />}
    </li>
  )
}

export function CandidateScreen({ items, choices, busy, onBack, onChoose, onRetry, onTransfer }: CandidateScreenProps) {
  // 여러 목록에 있는 같은 곡은 한 번만 확인하고 모든 자리에 같은 선택을 적용한다.
  const copies = new Map<string, Item[]>()
  for (const item of items) copies.set(songKey(item.source), [...(copies.get(songKey(item.source)) ?? []), item])
  const songs = [...copies.values()].map(([first]) => first)
  // 서버가 확신한 곡만 찾은 곡이다. 비슷한 후보만 있는 곡은 추천 곡을 골라 둔 채 확인 필요 탭에서 보여 준다.
  const found = songs.filter((i) => i.state === 'AUTO_SELECTED')
  const uncertain = songs.filter((i) => i.state !== 'AUTO_SELECTED' && i.candidates.length > 0)
  const absent = songs.filter((i) => i.state !== 'AUTO_SELECTED' && i.candidates.length === 0)
  const missing = [...uncertain, ...absent]
  const [tab, setTab] = useState<'found' | 'missing'>(found.length > 0 ? 'found' : 'missing')
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [repeatClosed, setRepeatClosed] = useState(false)
  const [previousPlaylists, setPreviousPlaylists] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    let current = true
    void fetchSummaries('TRANSFER').then((jobs) => {
      const ids = jobs.flatMap((job) => job.targets.filter((target) => target.remoteId).map((target) => target.sourceId))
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
  const showRepeat = repeated.size > 0 && !repeatClosed
  const shown = tab === 'found' ? found : missing
  const visible = shown.slice(0, limit)
  const groups = tab === 'found'
    ? [{ label: '', count: found.length, items: visible }]
    : [
                          { label: '', count: uncertain.length, items: visible.filter((i) => i.candidates.length > 0) },
        { label: '찾지 못한 곡', count: absent.length, items: visible.filter((i) => i.candidates.length === 0) },
      ].filter((group) => group.items.length > 0)

  function openTab(next: 'found' | 'missing') {
    setTab(next)
    setLimit(PAGE_SIZE)
  }

  function choose(item: Item, videoId: string, picked = false) {
    const same = copies.get(songKey(item.source))!.map((i) => [itemKey(i.source), videoId])
    onChoose({ ...choices, ...Object.fromEntries(same) }, picked ? itemKey(item.source) : undefined)
  }

  return (
    <ScreenLayout onBack={onBack}>
      <ScreenHeader
        title={chosen > 0 ? '옮길 준비가 됐어요' : '옮길 곡이 없어요'}
        subtitle={chosen > 0 ? `${chosen}곡을 플레이리스트로 옮길게요` : '아래에서 곡을 고르면 옮길 수 있어요'}
      />

      <div className="flex shrink-0 gap-[var(--spacing-16)]">
        {([['found', '찾은 곡', found.length], ['missing', '확인 필요', missing.length]] as const).map(([id, label, count]) => (
          <button
            key={id}
            aria-pressed={tab === id}
            onClick={() => openTab(id)}
            className={`flex-1 cursor-pointer rounded-[var(--radius-12)] border py-[8px] text-[13px] leading-[22px] font-bold text-[var(--color-text-inverse)] ${
              tab === id ? 'glass border-[var(--color-bg-secondary)] bg-[var(--color-bg-secondary)]' : 'border-[var(--color-bg-secondary)] bg-transparent'
            }`}
          >
            {label} {count}
          </button>
        ))}
      </div>

      {/* 스크롤바를 2px 더 오른쪽에 두어 목록과 6px 떨어뜨린다. 내용 폭은 아래 버튼과 같다.
          말풍선이 떠 있는 동안에는 마지막 곡이 가려지지 않게 아래를 비운다. */}
      <div className={`scroll-area -mt-[8px]! -mr-[12px]! pr-[6px]! flex min-h-0 flex-1 flex-col gap-[var(--spacing-12)] ${showRepeat ? 'pb-[var(--spacing-56)]!' : ''}`}>
        {shown.length === 0 && (
          <p className="m-0 pt-[10px] text-body-small text-[var(--color-text-inverse-2)]">{tab === 'found' ? '찾은 곡이 없어요.' : '확인이 필요한 곡이 없어요.'}</p>
        )}
        {groups.map((group) => (
          <section key={group.label} className="shrink-0">
            {group.label && <h3 className="m-0 pt-[var(--spacing-8)] pb-[2px] text-body-md-bold text-[var(--color-text-inverse)]">{group.label} <span className="font-normal">{group.count}곡</span></h3>}
            <ul className="m-0 flex list-none flex-col p-0">
              {group.items.map((item) => {
                const Row = tab === 'found' ? FoundRow : MissingRow
                return <Row key={itemKey(item.source)} item={item} choice={choiceOf(item)} onSelect={(videoId, picked) => choose(item, videoId, picked)} />
              })}
            </ul>
          </section>
        ))}
        {shown.length > limit && (
          <PrimaryButton variant="outline" className="h-[36px]! text-[13px]!" onClick={() => setLimit(limit + PAGE_SIZE)}>
            {shown.length - limit}곡 더 보기
          </PrimaryButton>
        )}
      </div>

      <div className="relative flex shrink-0 flex-col gap-[var(--spacing-8)]">
        {showRepeat && <RepeatBubble titles={[...repeated.values()]} pointing={!failed} onClose={() => setRepeatClosed(true)} />}
        {failed && <PrimaryButton variant="outline" disabled={busy} onClick={onRetry}>실패한 곡 다시 검색</PrimaryButton>}
        <PrimaryButton disabled={busy || chosen === 0} onClick={onTransfer}>
          <img src="/assets/icon-ytmusic.svg" alt="" className="size-5" />
          YouTube Music으로 옮기기
        </PrimaryButton>
      </div>
    </ScreenLayout>
  )
}
