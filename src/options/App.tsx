import { useState } from 'react'
import { api } from '../service/client'

export function App() {
  const [message, setMessage] = useState('')
  return <main className="muma-service" style={{ maxWidth: 560, margin: '40px auto', padding: 24, background: '#f7f8fa', color: '#17212b', lineHeight: 1.8 }}>
    <h1 style={{ fontSize: 24, fontWeight: 700 }}>muma 설정</h1>
    <p>멜론·지니 플레이리스트를 YouTube Music 플레이리스트로 이전합니다.</p>
    <p>멜론·지니 로그인 정보는 브라우저에서만 사용합니다. 이전 내역은 30일 보관하며, 서버 재시작이나 인증 만료 후에는 Google 재연결이 필요합니다.</p>
    <button onClick={() => { void api('/auth/google/disconnect', 'POST').then(() => setMessage('YouTube 연결을 해제했습니다.')).catch(() => setMessage('먼저 확장에서 로그인해 주세요.')) }}>YouTube 연결 해제</button>
    <p role="status">{message}</p>
    <p>최근 내역 조회와 계정 삭제는 툴바의 muma 아이콘에서 이용할 수 있습니다. 계정을 삭제해도 Google에 생성된 플레이리스트는 유지됩니다.</p>
  </main>
}
