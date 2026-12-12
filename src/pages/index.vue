<template>
  <div
    ref="mainRef"
    class="main"
    :class="{
      'main--bulk': appStore.multiSelectActive,
      'main--split': appStore.splitDocOpen,
      'main--split-left': appStore.splitDocOpen && appStore.splitDocSide === 'left',
      'main--resizing': resizing,
    }"
  >
    <div class="main__board flex_c_v flex_start">
      <Tabs />
      <SoundContainer />
    </div>

    <div
      v-if="appStore.splitDocOpen"
      class="main__split-handle"
      role="separator"
      aria-orientation="vertical"
      :aria-label="$t('splitDoc.resizeHandle')"
      @pointerdown="startResize"
    />

    <div
      v-if="appStore.splitDocOpen"
      class="main__doc-pane"
      :style="{ flexBasis: appStore.splitDocWidthPct + '%' }"
    >
      <SplitDocPane />
    </div>
  </div>
</template>

<script setup lang="ts">
import { onUnmounted, ref } from 'vue'

const appStore = useAppStore()
const mainRef = ref<HTMLElement | null>(null)
const resizing = ref(false)

function onPointerMove(e: PointerEvent) {
  const el = mainRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  const pctFromLeft = ((e.clientX - rect.left) / rect.width) * 100
  const docPct = appStore.splitDocSide === 'left' ? pctFromLeft : 100 - pctFromLeft
  appStore.setSplitDocWidthPct(docPct)
}

function stopResize() {
  resizing.value = false
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', stopResize)
  window.removeEventListener('pointercancel', stopResize)
}

function startResize(e: PointerEvent) {
  e.preventDefault()
  resizing.value = true
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', stopResize)
  window.addEventListener('pointercancel', stopResize)
}

onUnmounted(() => {
  stopResize()
})
</script>
