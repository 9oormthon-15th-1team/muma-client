import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { SnackbarProvider } from '../components/ui'
import { App } from './App'
import { watchAnalytics } from '../lib/analytics'
import '../index.css'

// 동의하기 전에는 기록하는 코드를 불러오지도 않는다.
watchAnalytics((apiKey, deviceId) => {
  void import('./recording').then(({ startRecording, stopRecording }) => (deviceId ? startRecording(apiKey, deviceId) : stopRecording()))
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SnackbarProvider>
      <App />
    </SnackbarProvider>
  </StrictMode>,
)
