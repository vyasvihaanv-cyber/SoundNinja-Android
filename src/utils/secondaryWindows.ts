import { invoke } from '@tauri-apps/api/core'
import { WebviewWindow } from '@tauri-apps/api/webviewWindow'
import { tt } from '~/utils/tt'
import { isMobile } from '~/utils/platform'
import { isTauriWebShimActive } from '~/utils/tauriWebShim'

export type SecondaryWindowSpec = {
  label: string
  url: string
  title: string
  width: number
  height: number
  minWidth?: number
  minHeight?: number
}

export const RECORD_EDITOR: SecondaryWindowSpec = {
  label: 'record-editor',
  url: '#/record-editor',
  title: 'Record Editor',
  width: 960,
  height: 780,
  minWidth: 720,
  minHeight: 560,
}

export const THEME_CREATOR: SecondaryWindowSpec = {
  label: 'theme-creator',
  url: '#/theme-creator',
  title: 'Theme Creator',
  width: 940,
  height: 720,
  minWidth: 720,
  minHeight: 560,
}

export const PLAYING_LIST: SecondaryWindowSpec = {
  label: 'playing-list',
  url: '#/playing-list',
  title: 'Playing List',
  width: 520,
  height: 560,
  minWidth: 380,
  minHeight: 320,
}

const inflight = new Map<string, Promise<void>>()

/** Match main-window chrome prefs when spawning tool windows. */
function chromeDecorations(): boolean {
  try {
    const s = useAppSettingsStore()
    return s.titlebarMode === 'system' && !s.hideTitlebar
  } catch {
    return false
  }
}

/**
 * Show + focus a tool window, creating it if needed.
 *
 * On mobile (Android/iOS), secondary WebView windows do not exist, so tool
 * views open as full-screen in-app modal overlays inside the main WebView.
 */
export async function openSecondaryWindow(spec: SecondaryWindowSpec): Promise<void> {
  if (isMobile() || isTauriWebShimActive()) {
    const appStore = useAppStore()
    if (
      spec.label === 'record-editor'
      || spec.label === 'theme-creator'
      || spec.label === 'playing-list'
    ) {
      appStore.openToolModal(spec.label)
    }
    return
  }

  const pending = inflight.get(spec.label)
  if (pending) return pending

  const titleKey =
    spec.label === 'record-editor'
      ? 'windows.recordEditor'
      : spec.label === 'theme-creator'
        ? 'windows.themeCreator'
        : spec.label === 'playing-list'
          ? 'windows.playingList'
          : ''
  const open = invoke('open_tool_window', {
    spec: {
      label: spec.label,
      url: spec.url,
      title: titleKey ? tt(titleKey) : spec.title,
      width: spec.width,
      height: spec.height,
      minWidth: spec.minWidth ?? null,
      minHeight: spec.minHeight ?? null,
      decorations: chromeDecorations(),
    },
  }).finally(() => {
    inflight.delete(spec.label)
  }) as Promise<void>

  inflight.set(spec.label, open)
  return open
}

/** Destroy a secondary window so its WebView2 process is released. */
export async function destroySecondaryWindow(label: string): Promise<void> {
  if (isMobile() || isTauriWebShimActive()) {
    const appStore = useAppStore()
    if (appStore.activeToolModal === label) {
      appStore.closeToolModal()
    }
    return
  }
  const win = await WebviewWindow.getByLabel(label)
  if (!win) return
  await win.destroy()
}
