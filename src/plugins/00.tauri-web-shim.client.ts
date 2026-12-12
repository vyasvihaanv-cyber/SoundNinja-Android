import { installTauriWebShim } from '~/utils/tauriWebShim'

// Install synchronously when this plugin module executes (before App setup runs).
installTauriWebShim()

export default defineNuxtPlugin(() => {
  installTauriWebShim()
})
