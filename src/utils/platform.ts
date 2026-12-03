import { ref, readonly } from 'vue'
import { platform } from '@tauri-apps/plugin-os'

const cachedMobile = ref(false)
const cachedAndroid = ref(false)

function detectSyncFromUa(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Android/i.test(navigator.userAgent || '')
}

if (typeof document !== 'undefined' && detectSyncFromUa()) {
  cachedMobile.value = true
  cachedAndroid.value = true
  document.documentElement.classList.add('is-mobile', 'is-android')
}

export async function initPlatformFlags(): Promise<{ mobile: boolean; android: boolean }> {
  let p = ''
  try {
    p = await platform()
  } catch {
    p = detectSyncFromUa() ? 'android' : ''
  }
  const android = p === 'android'
  const mobile = android || p === 'ios'
  cachedAndroid.value = android
  cachedMobile.value = mobile
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('is-mobile', mobile)
    document.documentElement.classList.toggle('is-android', android)
  }
  return { mobile, android }
}

export function isAndroid(): boolean {
  return cachedAndroid.value || detectSyncFromUa()
}

export function isMobile(): boolean {
  return cachedMobile.value || detectSyncFromUa()
}

export function usePlatformFlags() {
  return {
    isMobile: readonly(cachedMobile),
    isAndroid: readonly(cachedAndroid),
  }
}
