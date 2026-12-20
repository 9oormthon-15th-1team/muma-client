/// <reference types="vite/client" />
/// <reference types="chrome" />

interface ImportMetaEnv {
  /** 없으면 사용 통계를 보내지 않는다 */
  readonly VITE_AMPLITUDE_API_KEY?: string
}
