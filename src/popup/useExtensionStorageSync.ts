import { useEffect, type Dispatch, type SetStateAction } from 'react'
import { withSongs, withSongSelection, type LoadedSongs } from '../lib/playlistPreview'
import type { ExtractResult } from '../lib/types'
import { type Job } from '../service/client'
import { fetchJob } from '../service/jobs'
import { ERROR_MESSAGES } from './messages'

interface StorageSyncHandlers {
  setMovingId: (id: string | undefined) => void
  setJob: Dispatch<SetStateAction<Job | undefined>>
  setView: (view: 'home' | 'flow' | 'history' | 'account') => void
  setExtracted: Dispatch<SetStateAction<ExtractResult | undefined>>
  setSelected: Dispatch<SetStateAction<Record<string, boolean>>>
  setExtracting: (extracting: boolean) => void
  setLoadingSongs: (loading: boolean) => void
  setError: (error: string) => void
}

/** 백그라운드가 이전을 접수하거나 가져오기를 마치면 열려 있는 팝업의 화면을 바꾼다. */
export function useExtensionStorageSync({
  setMovingId,
  setJob,
  setView,
  setExtracted,
  setSelected,
  setExtracting,
  setLoadingSongs,
  setError,
}: StorageSyncHandlers) {
  useEffect(() => {
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (changes.muma_move_v2) setMovingId(changes.muma_move_v2.newValue?.matchId)
      const active = changes.muma_active_v2?.newValue
      if (active?.kind === 'TRANSFER') {
        void fetchJob(active.kind, active.id)
          .then((next) => { setJob(next); setView('flow') })
          .catch(() => {})
      }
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
          ? { ...previous, playlists: withSongs(previous.playlists, songs.playlists) }
          : previous)
        setSelected((previous) => withSongSelection(previous, songs.playlists))
      }
      const notice = changes.muma_notice_v2?.newValue
      if (notice) {
        setError(ERROR_MESSAGES[notice] ?? notice)
        setExtracting(false)
        void chrome.storage.local.remove('muma_notice_v2')
      }
    }
    chrome.storage.onChanged.addListener(onChanged)
    return () => chrome.storage.onChanged.removeListener(onChanged)
  }, [])
}
