import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { vi } from 'vitest'

export const onChanged = { addListener: vi.fn(), removeListener: vi.fn() }

export interface MountedApp {
  root: Root
  element: HTMLDivElement
  button: (text: string) => HTMLButtonElement
  click: (text: string) => Promise<void>
  label: (text: string) => HTMLButtonElement
  cleanup: () => Promise<void>
}

export function mountPopupContainer(): MountedApp {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('chrome', {
    runtime: { sendMessage: vi.fn(async () => ({ importing: false })) },
    storage: { onChanged, local: { get: vi.fn(async () => ({ muma_active_v2: { id: 'job', kind: 'TRANSFER' } })) } },
  })
  const element = document.createElement('div')
  document.body.append(element)
  const root = createRoot(element)
  const button = (text: string) => [...element.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!
  const click = (text: string) => act(async () => button(text).click())
  const label = (text: string) => element.querySelector<HTMLButtonElement>(`[aria-label="${text}"]`)!
  const cleanup = async () => {
    await act(async () => root.unmount())
    element.remove()
    vi.unstubAllGlobals()
  }
  return { root, element, button, click, label, cleanup }
}
