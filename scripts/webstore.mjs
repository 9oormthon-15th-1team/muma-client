// 빌드한 확장을 Chrome 웹 스토어에 올리고 심사를 신청한다. 심사를 통과하면 바로 공개된다.
// API 문서: https://developer.chrome.com/docs/webstore/using-api
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const HOST = 'https://chromewebstore.googleapis.com'
const POLL_MS = 5_000
const MAX_POLLS = 60

export function compareVersions(a, b) {
  const [left, right] = [a, b].map((version) => version.split('.').map(Number))
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0)
    if (difference) return difference
  }
  return 0
}

const versionsOf = (revision) => (revision?.distributionChannels ?? []).map(({ crxVersion }) => crxVersion).filter(Boolean)

/** 새로 올릴 버전이면 undefined를, 올릴 필요가 없으면 이유를 돌려준다. 심사 중인 다른 버전이 있으면 멈춘다. */
export function skipReason(version, status) {
  const published = versionsOf(status.publishedItemRevisionStatus)
  if (published.some((current) => compareVersions(version, current) <= 0)) return `스토어에 ${published.join(', ')} 버전이 공개되어 있습니다.`
  const submitted = status.submittedItemRevisionStatus
  if (submitted?.state !== 'PENDING_REVIEW') return undefined
  const pending = versionsOf(submitted)
  if (pending.includes(version)) return `${version} 버전은 이미 심사 중입니다.`
  // 먼저 신청한 심사를 마음대로 취소하지 않고 사람이 정하게 한다.
  throw new Error(`${pending.join(', ') || '다른'} 버전이 심사 중입니다. 심사가 끝난 뒤 다시 실행하거나, 개발자 대시보드에서 심사를 취소하고 다시 실행하세요.`)
}

export async function release({ version, zip, token, publisherId, extensionId, wait = (ms) => new Promise((done) => setTimeout(done, ms)), log = console.log }) {
  const item = `v2/publishers/${publisherId}/items/${extensionId}`
  const call = async (path, init) => {
    const response = await fetch(`${HOST}/${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...init?.headers } })
    const text = await response.text()
    if (!response.ok) throw new Error(`${path.split(':').pop()} 요청이 실패했습니다(HTTP ${response.status}): ${text}`)
    return JSON.parse(text)
  }

  const reason = skipReason(version, await call(`${item}:fetchStatus`))
  if (reason) {
    log(`심사를 신청하지 않습니다. ${reason}`)
    return false
  }

  let { uploadState } = await call(`upload/${item}:upload`, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: zip })
  for (let i = 0; uploadState === 'IN_PROGRESS' && i < MAX_POLLS; i++) {
    await wait(POLL_MS)
    uploadState = (await call(`${item}:fetchStatus`)).lastAsyncUploadState
  }
  if (uploadState !== 'SUCCEEDED') throw new Error(`업로드를 마치지 못했습니다: ${uploadState}`)

  const { state, warningInfo } = await call(`${item}:publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH' }),
  })
  for (const { reason, description } of warningInfo?.warnings ?? []) log(`::warning::${reason}: ${description}`)
  log(`${version} 버전의 심사를 신청했습니다. 상태: ${state}`)
  return true
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [zipPath, manifestPath] = process.argv.slice(2)
  const { CWS_ACCESS_TOKEN: token, CWS_PUBLISHER_ID: publisherId, CWS_EXTENSION_ID: extensionId } = process.env
  const { version } = JSON.parse(await readFile(manifestPath, 'utf8'))
  await release({ version, zip: await readFile(zipPath), token, publisherId, extensionId })
}
