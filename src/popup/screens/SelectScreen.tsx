import { useState } from 'react'
import type { Playlist } from '../../lib/types'
import { songSelectionKey } from '../../lib/playlistPreview'
import { PrimaryButton, CheckCircle, IconArrow, SelectionBadge, StatCard, ScreenLayout, ScreenHeader } from '../../components/ui'

interface SelectScreenProps {
  playlists: Playlist[]
  selectedPlaylists: Set<string>
  selectedSongs: Set<string>
  canProceed: boolean
  busy?: boolean
  onLoadSongs?: (playlist: Playlist) => void
  /** 다음 단계 버튼의 문구 */
  nextLabel?: string
  /** 켜면 곡 확인 없이 AI가 고른 곡으로 바로 옮긴다 */
  autoConfirm?: boolean
  /** 없으면 체크 박스를 보이지 않는다 */
  onToggleAutoConfirm?: () => void
  onToggleAllPlaylists: () => void
  onToggleSong: (seq: string, songId: string) => void
  onToggleAllSongs: (pl: Playlist) => void
  onBack: () => void
  onNext: () => void
}

function PlaylistCard({
  playlist,
  selected,
  expanded,
  selectedSongs,
  busy,
  onLoadSongs,
  onExpand,
  onToggleSong,
  onToggleAllSongs,
}: {
  playlist: Playlist
  selected: boolean
  expanded: boolean
  selectedSongs: Set<string>
  busy: boolean
  onLoadSongs?: () => void
  onExpand: () => void
  onToggleSong: (songId: string) => void
  onToggleAllSongs: () => void
}) {
  const allSongsSelected = playlist.pendingSongs
    ? selected
    : playlist.songs.length > 0 && playlist.songs.every((s) => selectedSongs.has(songSelectionKey(playlist.seq, s.songId)))
  const songCount = playlist.pendingSongs ? playlist.pendingSongs.expectedCount : playlist.songCount

  return (
    <div className={`glass flex shrink-0 flex-col gap-[var(--spacing-12)] rounded-[var(--radius-12)] border px-[var(--spacing-16)] py-[var(--spacing-12)] ${
      selected ? 'border-[var(--color-brand-primary)] bg-[rgba(248,250,252,0.1)]' : 'border-[var(--color-bg-secondary)] bg-[var(--color-glass)]'
    }`}>
      <div className={`flex items-center py-[var(--spacing-4)] ${expanded ? 'border-b border-[var(--color-bg-secondary)]' : ''}`}>
        <div className="flex flex-1 items-center gap-[var(--spacing-8)] py-[var(--spacing-4)]">
          <button disabled={busy || songCount === 0} onClick={onToggleAllSongs} className="cursor-pointer border-none bg-transparent p-0">
            <CheckCircle checked={allSongsSelected} />
          </button>
          <div className="flex flex-col gap-[var(--spacing-4)]">
            <span className="text-body-small-bold text-[var(--color-text-inverse)]">{playlist.title}</span>
            <span className="text-caption text-[var(--color-text-inverse)]">{songCount === undefined ? '곡 수 확인 전' : `${songCount}곡`}</span>
          </div>
        </div>
        <IconArrow expanded={expanded} disabled={busy} label={`${playlist.title} 곡 목록 ${expanded ? '접기' : '펼치기'}`} onClick={onExpand} />
      </div>
      {expanded && playlist.pendingSongs && (
        busy
          ? <p role="status" className="m-0 text-body-small text-[var(--color-text-inverse)]">곡을 불러오는 중이에요</p>
          : <PrimaryButton variant="outline" onClick={onLoadSongs}>곡 다시 불러오기</PrimaryButton>
      )}
      {expanded && !playlist.pendingSongs && (
        <div className="flex flex-col gap-[var(--spacing-8)]">
          {playlist.songs.map((song, i) => (
            <button
              key={`${i}:${song.songId}`}
              disabled={busy}
              onClick={() => onToggleSong(song.songId)}
              className="flex cursor-pointer items-center gap-[var(--spacing-8)] border-none bg-transparent p-0 text-left"
            >
              <CheckCircle
                checked={selectedSongs.has(songSelectionKey(playlist.seq, song.songId))}
                size={16}
              />
              <span className="text-body-small text-[var(--color-text-inverse)]">
                {song.title}
                <span className="text-[var(--color-text-inverse-2)]"> · {song.artist}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function SelectScreen({
  playlists,
  selectedPlaylists,
  selectedSongs,
  canProceed,
  busy = false,
  onLoadSongs,
  nextLabel = '다음',
  autoConfirm,
  onToggleAutoConfirm,
  onToggleAllPlaylists,
  onToggleSong,
  onToggleAllSongs,
  onBack,
  onNext,
}: SelectScreenProps) {
  const [expandedSeq, setExpandedSeq] = useState<string | null>(null)

  const songCount = (pl: Playlist) => pl.pendingSongs ? pl.pendingSongs.expectedCount : pl.songCount
  const selectable = playlists.filter((pl) => songCount(pl) !== 0)
  const totalSongs = playlists.some((pl) => songCount(pl) === undefined)
    ? undefined : playlists.reduce((sum, pl) => sum + (songCount(pl) ?? 0), 0)
  const allSelected = selectable.length > 0 && selectedPlaylists.size === selectable.length
  const selectedCountUnknown = playlists.some((pl) => selectedPlaylists.has(pl.seq) && songCount(pl) === undefined)
  const selectedSongCount = playlists
    .filter((pl) => selectedPlaylists.has(pl.seq))
    .reduce(
      (sum, pl) =>
        sum + (pl.pendingSongs ? pl.pendingSongs.expectedCount ?? 0
          : pl.songs.filter((s) => selectedSongs.has(songSelectionKey(pl.seq, s.songId))).length),
      0,
    )

  function toggleExpand(playlist: Playlist) {
    const opening = expandedSeq !== playlist.seq
    setExpandedSeq(opening ? playlist.seq : null)
    if (opening && playlist.pendingSongs) onLoadSongs?.(playlist)
  }

  return (
    <ScreenLayout onBack={onBack} scrollable>
      <ScreenHeader title="옮길 플레이리스트를 선택해주세요" subtitle={`총 ${playlists.length}개의 플레이리스트를 찾았어요.`} />

      <div className="flex shrink-0 gap-[var(--spacing-16)]">
        <StatCard label="총 플레이리스트" value={`${playlists.length}개`} />
        <StatCard label="총 수록곡" value={totalSongs === undefined ? '확인 전' : `${totalSongs}곡`} />
      </div>

      <div className="flex flex-col gap-[var(--spacing-16)]">
        <div className="flex items-center justify-between border-b border-[var(--color-bg-secondary)] py-[var(--spacing-8)]">
          <button disabled={busy || selectable.length === 0} onClick={onToggleAllPlaylists} className="flex cursor-pointer items-center gap-[var(--spacing-8)] border-none bg-transparent p-0">
            <CheckCircle checked={allSelected} />
            <span className="text-body-small-bold text-[var(--color-text-inverse)]">전체선택</span>
          </button>
          <SelectionBadge count={selectedPlaylists.size} />
        </div>
        {playlists.map((pl) => (
          <PlaylistCard
            key={pl.seq}
            playlist={pl}
            selected={selectedPlaylists.has(pl.seq)}
            expanded={expandedSeq === pl.seq}
            selectedSongs={selectedSongs}
            busy={busy}
            onExpand={() => toggleExpand(pl)}
            onLoadSongs={() => onLoadSongs?.(pl)}
            onToggleSong={(songId) => onToggleSong(pl.seq, songId)}
            onToggleAllSongs={() => onToggleAllSongs(pl)}
          />
        ))}
      </div>

      <p className="m-0 shrink-0 text-center text-body-small-bold text-[var(--color-text-inverse)]">
        {selectedPlaylists.size}개 플레이리스트{!selectedCountUnknown && ` · ${selectedSongCount}곡`} 선택됨
      </p>

      {onToggleAutoConfirm && <button
        role="checkbox"
        aria-checked={!!autoConfirm}
        disabled={busy}
        onClick={onToggleAutoConfirm}
        className="flex shrink-0 cursor-pointer items-start gap-[var(--spacing-8)] border-none bg-transparent p-0 text-left"
      >
        <CheckCircle checked={!!autoConfirm} />
        <span className="flex flex-col">
          <span className="text-body-small-bold text-[var(--color-text-inverse)]">AI 추천으로 곡 확정하기</span>
          <span className="text-caption text-[var(--color-text-inverse-2)]">곡을 하나씩 확인하지 않고 추천 곡으로 바로 옮겨요.</span>
        </span>
      </button>}

      <PrimaryButton variant={canProceed ? 'primary' : 'outline'} disabled={!canProceed} onClick={onNext}>
        {canProceed || busy ? nextLabel : '선택한 플레이리스트 옮기기'}
      </PrimaryButton>
    </ScreenLayout>
  )
}
