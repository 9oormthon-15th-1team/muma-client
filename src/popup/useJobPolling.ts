import { useEffect, type Dispatch, type SetStateAction } from 'react'
import { isRunning, type Job } from '../service/client'
import { refreshJob } from '../service/jobs'

// 찾은 곡이 바로 보이도록 처음에는 자주 확인한다. 계속 자주 확인하면 서버의 시간당 요청 한도를 넘으므로 곧 간격을 늘린다.
const FAST_POLL_MS = 500
const POLL_MS = 2000
const FAST_POLL_PERIOD_MS = 15_000
// 중단한 이전의 결과를 기다리는 최대 시간. 서버가 다시 시작되면 결과가 오지 않을 수 있다.
const SETTLE_MS = 120_000
const pollDelay = (elapsed: number) => (elapsed < FAST_POLL_PERIOD_MS ? FAST_POLL_MS : POLL_MS)

/** 중단했지만 이미 보낸 곡이 들어갔는지 서버가 아직 확인하는 중인지 */
export const isSettling = (job: Job) => job.status === 'CANCELLED' && job.data.items.some((i) => i.state === 'INTENT')

export function useJobPolling(
  job: Job | undefined,
  moving: boolean,
  setJob: Dispatch<SetStateAction<Job | undefined>>,
  setError: (message: string) => void,
) {
  const settling = !!job && isSettling(job)
  useEffect(() => {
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
  }, [job?.id, job?.status, moving, settling, setJob, setError])
}
