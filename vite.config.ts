import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { crx } from '@crxjs/vite-plugin'
import type { Plugin } from 'vite'
import manifest from './manifest.config'

// Amplitude SDK에는 자사 화면에서 쓰는 원격 스크립트 로더가 들어 있다. muma는 쓰지 않지만,
// 확장은 원격 코드를 담을 수 없으므로(Chrome 웹 스토어 정책) 번들에서 뺀다.
function removeAmplitudeRemoteScripts(): Plugin {
  const loader = /export var asyncLoadScript = function \(url\) \{[\s\S]*?\n\};/
  return {
    name: 'remove-amplitude-remote-scripts',
    apply: 'build',
    transform(code, id) {
      if (!id.includes('@amplitude')) return
      const next = code
        .replace(loader, "export var asyncLoadScript = function () { return Promise.reject(new Error('remote scripts are disabled')); };")
        .replace(/https:\/\/cdn\.amplitude\.com\/[^'"]*/g, '')
      return next === code ? undefined : { code: next, map: null }
    },
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        // SDK를 올렸을 때 로더의 모양이 바뀌어 다시 섞이면 빌드를 멈춘다.
        if (chunk.type === 'chunk' && /cdn\.amplitude\.com|createElement\(["'`]script["'`]\)[^}]{0,80}\.src\s*=/.test(chunk.code)) {
          this.error(`${chunk.fileName}에 Amplitude 원격 스크립트 로더가 남아 있습니다.`)
        }
      }
    },
  }
}

// CRXJS가 manifest.config.ts를 읽어 엔트리포인트를 자동으로 번들링하고,
// 개발 모드에서 HMR(Hot Module Replacement)을 제공합니다.
export default defineConfig(({ command }) => ({
  plugins: [removeAmplitudeRemoteScripts(), react(), tailwindcss(), crx({ manifest })],
  // 프로덕션 번들에는 디버그 로그를 남기지 않는다 — OAuth 토큰·인증 코드가
  // 콘솔에 노출되는 것을 방지. warn/error는 장애 추적을 위해 유지.
  esbuild:
    command === 'build'
      ? { pure: ['console.log', 'console.info', 'console.debug'] }
      : undefined,
  server: {
    // CRXJS HMR을 위한 고정 포트 (콘텐츠 스크립트 HMR 안정화)
    port: 5175,
    strictPort: true,
    hmr: {
      port: 5175,
    },
    // Vite 6는 dev 서버로의 cross-origin 요청을 기본 차단한다.
    // 확장 프로그램(chrome-extension://)이 @vite/env·HMR 스크립트를 받도록 허용.
    cors: {
      origin: [/^chrome-extension:\/\//],
    },
  },
}))
