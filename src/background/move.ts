import { api, ApiError, createJob, isRunning, selectionsOf, type Job, type Move } from '../service/client'
import { fetchJob, refreshJob } from '../service/jobs'

const POLL_MS = 3_000
// 서비스 워커가 종료되면 함께 사라진다. 이어서 할 이전은 저장소의 muma_move_v2로 안다.
let working = false
// 바뀐 곡만 이어서 받도록 기억해 둔 작업
let known: Job | undefined

const savedMove = async (): Promise<Move | undefined> => (await chrome.storage.local.get('muma_move_v2')).muma_move_v2

async function stop(notice?: string) {
  await chrome.storage.local.remove('muma_move_v2')
  if (notice) await chrome.storage.local.set({ muma_notice_v2: notice })
}

async function advance(move: Move) {
  const job = known?.id === move.matchId ? await refreshJob(known) : await fetchJob('MATCH', move.matchId)
  known = job
  if (isRunning(job)) return
  if (job.status !== 'COMPLETED') return stop()
  if (!move.retried && job.data.items.some((i) => i.state === 'SEARCH_FAILED')) {
    await chrome.storage.local.set({ muma_move_v2: { ...move, retried: true } })
    // 다시 검색하지 못해도 찾은 곡은 옮긴다.
    await api(`/matches/${move.matchId}/retry`, 'POST').catch(() => {})
    return
  }
  const selections = selectionsOf(job)
  if (selections.every((s) => s.skip)) return stop('NO_TRACKS_SELECTED')
  await createJob('/transfers', { matchId: job.id, selections })
}

// 팝업은 언제든 닫힐 수 있으므로 검색이 끝나기를 기다렸다가 이전을 접수하는 일까지 여기서 한다.
export async function finishMove(): Promise<void> {
  if (working) return
  working = true
  try {
    for (let move = await savedMove(); move; move = await savedMove()) {
      try {
        await advance(move)
      } catch (e) {
        // 서버가 거절했을 때만 멈춘다. 연결이 끊긴 것이면 잠시 뒤 다시 시도한다.
        if (e instanceof ApiError) await stop(e.message)
      }
      if (await savedMove()) await new Promise((resolve) => setTimeout(resolve, POLL_MS))
    }
  } finally {
    working = false
    known = undefined
  }
}
