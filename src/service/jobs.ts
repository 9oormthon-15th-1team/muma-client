import { api, itemKey, type Job, type JobSummary } from './client'

const listPath = (kind: string) => (kind === 'MATCH' ? '/matches' : '/transfers')

export const fetchJob = (kind: string, id: string) => api<Job>(`${listPath(kind)}/${id}`)

export const fetchSummaries = (kind: 'MATCH' | 'TRANSFER') => api<JobSummary[]>(`${listPath(kind)}?summary=true`)

/** 마지막으로 받은 작업에 그 뒤에 바뀐 곡만 받아 합친다. 번호를 주지 않는 이전 버전의 서버에서는 전체를 받는다. */
export async function refreshJob(job: Job): Promise<Job> {
  const { revision } = job.data
  if (revision === undefined) return fetchJob(job.kind, job.id)
  const latest = await api<Job>(`${listPath(job.kind)}/${job.id}?since=${revision}`)
  const changed = new Map(latest.data.items.map((item) => [itemKey(item.source), item]))
  return { ...latest, data: { ...latest.data, items: job.data.items.map((item) => changed.get(itemKey(item.source)) ?? item) } }
}
