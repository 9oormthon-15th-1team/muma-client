// 서버가 받는 곡 수(muma.max-tracks, muma.max-playlist-tracks)와 같아야 한다.
export const MAX_TRACKS = 5000
export const MAX_PLAYLIST_TRACKS = 1000

export const STATUS_LABELS: Record<string, string> = {
  QUEUED: '접수됨',
  RUNNING: '진행 중',
  COMPLETED: '처리 완료',
  PARTIAL: '일부 실패',
  FAILED: '실패',
  CANCELLED: '중단됨',
  RECONNECT_REQUIRED: 'Google 재연결 필요',
  QUOTA_PAUSED: '오늘의 이전 한도에 도달했습니다',
}

export const ERROR_MESSAGES: Record<string, string> = {
  ACTIVE_JOB_EXISTS: '이미 진행 중인 작업이 있어요. 최근 내역에서 확인해 주세요.',
  RATE_LIMITED: '요청이 많아요. 잠시 후 다시 시도해 주세요.',
  DAILY_SEARCH_LIMIT: `하루에 찾을 수 있는 ${MAX_TRACKS.toLocaleString()}곡을 넘어요. 곡을 줄이거나 내일 다시 시도해 주세요.`,
  WAIT_FOR_SAFE_STOP: '진행 중인 작업이 아직 끝나지 않았어요. 잠시 후 다시 삭제해 주세요.',
  MAINTENANCE: '지금은 점검 중이에요. 잠시 후 다시 시도해 주세요.',
  'Failed to fetch': '서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.',
  SESSION_EXPIRED: '로그인이 만료됐어요. 다시 로그인해 주세요.',
  UNAUTHORIZED: '로그인이 만료됐어요. 다시 로그인해 주세요.',
  RECONNECT_REQUIRED: 'Google 연결이 끊겼어요. 옮기기를 다시 눌러 주세요.',
  YOUTUBE_PERMISSION_REQUIRED: 'YouTube 권한이 빠졌어요. 옮기려면 Google 화면에서 YouTube 계정 관리 항목을 체크해 주세요.',
  YOUTUBE_CHANNEL_REQUIRED: '이 Google 계정에는 YouTube 채널이 없어요. YouTube에서 채널을 만든 뒤 다시 연결해 주세요.',
  YOUTUBE_CONNECT_FAILED: 'YouTube를 확인하지 못했어요. 옮길 때 한 번 더 연결해 주세요.',
  QUOTA_PAUSED: '오늘의 이전 한도에 도달했어요. 내일 다시 시도해 주세요.',
  GOOGLE_ACCOUNT_MISMATCH: '로그인한 계정과 다른 Google 계정이에요. 같은 계정으로 연결해 주세요.',
  GOOGLE_AUTH_CANCELLED: 'Google 연결을 취소했어요. 다시 시도해 주세요.',
  GOOGLE_AUTH_FAILED: 'Google 연결에 실패했어요. 다시 시도해 주세요.',
  INVALID_OAUTH_STATE: '연결 시간이 지났어요. 다시 시도해 주세요.',
  CHANNEL_MISMATCH: '이전을 시작할 때 사용한 YouTube 채널로 연결해 주세요.',
  NO_TRACKS_SELECTED: 'YouTube Music에서 옮길 수 있는 곡을 찾지 못했어요.',
  'The user did not approve access.': 'Google 연결 창이 닫혀 연결하지 못했어요. 다시 시도해 주세요.',
}

export const errorText = (e: unknown) => {
  const message = e instanceof Error ? e.message : '처리하지 못했습니다.'
  return ERROR_MESSAGES[message] ?? message
}
