<template>
    <div
        class="tab grid_c"
        :class="{ active: isActive }"
        :style="tabStyle"
        :data-tab-name="tabName"
        @click="onClick"
        @contextmenu.prevent="(e) => onContextMenu(e)"
        @pointerdown="longPress.onPointerDown"
        @pointermove="longPress.onPointerMove"
        @pointerup="longPress.onPointerUp"
        @pointercancel="longPress.onPointerCancel"
    >
        {{ tabName }}
    </div>
</template>

<script setup>
import { onUnmounted } from 'vue'
import { parseOverride } from '~/utils/colorOverride'
import { withAlpha } from '~/utils/themeTokens'
import { createLongPressHandlers } from '~/utils/longPress'

const props = defineProps({
  tabName: { type: String, required: true },
  isActive: { type: Boolean, default: false },
  tabColor: { type: String, default: '' },
})
const emit = defineEmits(['select', 'contextmenu'])

const longPress = createLongPressHandlers((pt) => {
  emit('contextmenu', { clientX: pt.clientX, clientY: pt.clientY })
})

onUnmounted(() => {
  longPress.cancel()
})

function onClick() {
  if (longPress.consumeSuppressedClick()) return
  emit('select')
}

function onContextMenu(e) {
  longPress.cancel()
  emit('contextmenu', e)
}

// Resolve per-tab override → --tab-* CSS vars (falls back to theme tokens).
const tabStyle = computed(() => {
  const o = parseOverride(props.tabColor)
  const style = {}
  // Legacy single-hex override: treat as accent → bg tint + border.
  if (o.border && !o.bg && !o.text) {
    style['--tab-bg'] = withAlpha(o.border, 0.2)
    style['--tab-bg-hover'] = withAlpha(o.border, 0.4)
    style['--tab-border'] = o.border
    style['--tab-border-hover'] = o.border
    style['--tab-text-active'] = '#eeeeee'
  } else {
    if (o.bg) style['--tab-bg'] = o.bg
    if (o.bgHover) style['--tab-bg-hover'] = o.bgHover
    if (o.text) {
      style['--tab-text'] = o.text
      style['--tab-text-active'] = o.text
    }
    if (o.textHover) style['--tab-text-hover'] = o.textHover
    if (o.border) style['--tab-border'] = o.border
    if (o.borderHover) style['--tab-border-hover'] = o.borderHover
  }
  return style
})
</script>
