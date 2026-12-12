<template>
    <div
        class="Soundbtn flex_c_v flex_wrap"
        :class="{ active: sound.active, loading, selected, 'has-gif': hasGif, 'gif-title-chip': showGifTitleChip, 'progress-paused': progressPaused, missing }"
        :style="btnStyle"
        :data-sound-index="sound.index"
        :data-sound-path="sound.path"
        @click="onClick"
        @contextmenu.prevent="(e) => onContextMenu(e)"
        @pointerdown="longPress.onPointerDown"
        @pointermove="longPress.onPointerMove"
        @pointerup="longPress.onPointerUp"
        @pointercancel="longPress.onPointerCancel"
        @mouseenter="hovered = true"
        @mouseleave="hovered = false"
    >
        <img
            v-if="gifSrc"
            class="sound-gif"
            :src="gifSrc"
            alt=""
            draggable="false"
            :style="{ objectPosition: gifPosX + '% ' + gifPosY + '%' }"
        />
        <span class="sound-label">{{ sound.name }}</span>
        <span v-if="metaBadges.length" class="sound-meta-badges" aria-hidden="true">
          <span
            v-for="b in metaBadges"
            :key="b.key"
            class="sound-meta-badge"
            :class="'sound-meta-badge--' + b.kind"
          >{{ b.label }}</span>
        </span>
        <span v-if="showBadges && badgeTags.length" class="sound-tag-badges" aria-hidden="true">
          <span
            v-for="tag in badgeTags"
            :key="tag.id"
            class="tag-badge"
            :style="{ '--tag-color': tag.color }"
          >{{ tag.name }}</span>
        </span>
        <span
          v-if="multiSelect && sound.id"
          class="sound-id-chip"
          :title="sound.id"
          @contextmenu.prevent.stop="copyId"
        >{{ sound.id }}</span>
        <span v-if="loading" class="sound-spinner" aria-hidden="true" />
    </div>
</template>

<script setup>
import { computed, onUnmounted, ref } from 'vue'
import { copyText } from '~/utils/clipboard'
import { createLongPressHandlers } from '~/utils/longPress'

const jsonStore = useJsonHandelingStore()
const appSettings = useAppSettingsStore()

const props = defineProps({
  sound: { type: Object, required: true },
  btnStyle: { type: Object, default: () => ({}) },
  loading: { type: Boolean, default: false },
  selected: { type: Boolean, default: false },
  multiSelect: { type: Boolean, default: false },
  /** Animated file URL, shown while this button plays its GIF. */
  gifAnimSrc: { type: String, default: '' },
  /** Still first frame, shown the rest of the time so no decoder stays alive. */
  gifPosterSrc: { type: String, default: '' },
  /** Animate unconditionally (the "play GIFs always" setting). */
  gifAnimate: { type: Boolean, default: false },
  /** Animate while the pointer is over this button. */
  gifAnimateOnHover: { type: Boolean, default: false },
  gifPosX: { type: Number, default: 50 },
  gifPosY: { type: Number, default: 50 },
  hasGif: { type: Boolean, default: false },
  progressPaused: { type: Boolean, default: false },
  missing: { type: Boolean, default: false },
})
const emit = defineEmits(['play', 'contextmenu'])

const longPress = createLongPressHandlers((pt) => {
  emit('contextmenu', { clientX: pt.clientX, clientY: pt.clientY, stopPropagation() {} })
})

onUnmounted(() => {
  longPress.cancel()
})

function onClick(e) {
  if (longPress.consumeSuppressedClick()) return
  emit('play', e)
}

function onContextMenu(e) {
  longPress.cancel()
  emit('contextmenu', e)
}

// Hover lives here on purpose. Held in the parent it invalidated a computed
// spanning every sound, so moving the mouse re-rendered the whole board.
const hovered = ref(false)

const gifSrc = computed(() => {
  if (!props.gifAnimSrc) return ''
  const animating = props.gifAnimate || (props.gifAnimateOnHover && hovered.value)
  return animating ? props.gifAnimSrc : props.gifPosterSrc || props.gifAnimSrc
})

function copyId() {
  copyText(props.sound.id)
}

const showBadges = computed(() => appSettings.showTagBadges !== false)
const showGifTitleChip = computed(() => appSettings.gifTitleChip !== false)

const badgeCap = computed(() => {
  if (typeof document === 'undefined') return 3
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--btn_width')
  const rem = parseFloat(raw) || 17.6
  if (rem < 8) return 1
  if (rem < 12) return 2
  return 3
})

const badgeTags = computed(() => {
  const ids = props.sound.tagIds ?? []
  if (!ids.length) return []
  const byId = new Map((jsonStore.configFile.tags ?? []).map((t) => [t.id, t]))
  const out = []
  for (const id of ids) {
    const tag = byId.get(id)
    if (tag) out.push(tag)
    if (out.length >= badgeCap.value) break
  }
  return out
})

const metaBadges = computed(() => {
  const s = props.sound
  const out = []
  if (s.channel === 'bgm') out.push({ key: 'bgm', kind: 'bgm', label: 'BGM' })
  if (Array.isArray(s.poolPaths) && s.poolPaths.length > 0) {
    out.push({
      key: 'pool',
      kind: 'pool',
      label: `${s.poolMode === 'sequential' ? 'SEQ' : 'RND'} ${s.poolPaths.length + 1}`,
    })
  }
  if (s.fxPreset && s.fxPreset !== 'none') {
    out.push({ key: 'fx', kind: 'fx', label: s.fxPreset.toUpperCase() })
  }
  if (typeof s.playbackRate === 'number' && Math.abs(s.playbackRate - 1) > 0.01) {
    out.push({ key: 'rate', kind: 'fx', label: `${Number(s.playbackRate).toFixed(2).replace(/\.?0+$/, '')}x` })
  }
  if (s.cueStartSecs || s.cueEndSecs || s.fadeInSecs || s.fadeOutSecs) {
    out.push({ key: 'cue', kind: 'cue', label: 'CUE' })
  }
  if (s.midiBinding) out.push({ key: 'midi', kind: 'ctrl', label: 'MIDI' })
  if (s.gamepadBinding) out.push({ key: 'gp', kind: 'ctrl', label: 'PAD' })
  return out.slice(0, 3)
})
</script>
