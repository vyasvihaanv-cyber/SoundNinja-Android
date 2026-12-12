<template>
  <DialogField
    v-if="sound"
    :title="$t('padEditor.title', { name: sound.name })"
    @close="close"
  >
    <div class="pad-editor">
      <div class="pad-editor__tabs" role="tablist">
        <button
          type="button"
          class="pad-editor__tab"
          :class="{ 'is-active': activeSection === 'audio' }"
          role="tab"
          @click="activeSection = 'audio'"
        >
          {{ $t('padEditor.tabAudio') }}
        </button>
        <button
          type="button"
          class="pad-editor__tab"
          :class="{ 'is-active': activeSection === 'pool' }"
          role="tab"
          @click="activeSection = 'pool'"
        >
          {{ $t('padEditor.tabPool') }}
          <span v-if="draftPoolPaths.length" class="pad-editor__count">{{ draftPoolPaths.length + 1 }}</span>
        </button>
        <button
          type="button"
          class="pad-editor__tab"
          :class="{ 'is-active': activeSection === 'triggers' }"
          role="tab"
          @click="activeSection = 'triggers'"
        >
          {{ $t('padEditor.tabTriggers') }}
        </button>
      </div>

      <!-- Tab 1: Audio Layer, Cues, Fades, Speed, FX & Ducking -->
      <div v-if="activeSection === 'audio'" class="pad-editor__panel">
        <div class="pad-editor__row">
          <label class="pad-editor__label">{{ $t('padEditor.channel') }}</label>
          <div class="pad-editor__seg">
            <button
              type="button"
              class="pad-editor__seg-btn"
              :class="{ 'is-active': draftChannel === 'sfx' }"
              @click="draftChannel = 'sfx'"
            >
              SFX
            </button>
            <button
              type="button"
              class="pad-editor__seg-btn"
              :class="{ 'is-active': draftChannel === 'bgm' }"
              @click="draftChannel = 'bgm'"
            >
              BGM
            </button>
          </div>
        </div>

        <div class="pad-editor__grid">
          <label class="pad-editor__field">
            <span>{{ $t('padEditor.cueStart') }}</span>
            <input v-model.number="draftCueStart" type="number" min="0" step="0.1" class="ui-input" />
          </label>
          <label class="pad-editor__field">
            <span>{{ $t('padEditor.cueEnd') }}</span>
            <input
              v-model.number="draftCueEnd"
              type="number"
              min="0"
              step="0.1"
              class="ui-input"
              :placeholder="sound.durationSecs ? sound.durationSecs.toFixed(1) : ''"
            />
          </label>
          <label class="pad-editor__field">
            <span>{{ $t('padEditor.fadeIn') }}</span>
            <input v-model.number="draftFadeIn" type="number" min="0" step="0.1" class="ui-input" />
          </label>
          <label class="pad-editor__field">
            <span>{{ $t('padEditor.fadeOut') }}</span>
            <input v-model.number="draftFadeOut" type="number" min="0" step="0.1" class="ui-input" />
          </label>
        </div>

        <div class="pad-editor__row">
          <label class="pad-editor__label">
            {{ $t('padEditor.speed') }}
            <strong>{{ draftPlaybackRate.toFixed(2) }}x</strong>
          </label>
          <div class="pad-editor__slider-wrap">
            <input
              v-model.number="draftPlaybackRate"
              type="range"
              min="0.5"
              max="2"
              step="0.05"
              class="pad-editor__range"
            />
            <button type="button" class="ui-btn ui-btn--ghost pad-editor__mini" @click="draftPlaybackRate = 1">
              1.0x
            </button>
          </div>
        </div>

        <div class="pad-editor__row">
          <label class="pad-editor__label">{{ $t('padEditor.fxPreset') }}</label>
          <select v-model="draftFxPreset" class="ui-input pad-editor__select">
            <option value="none">{{ $t('padEditor.fxNone') }}</option>
            <option value="radio">{{ $t('padEditor.fxRadio') }}</option>
            <option value="reverb">{{ $t('padEditor.fxReverb') }}</option>
            <option value="echo">{{ $t('padEditor.fxEcho') }}</option>
            <option value="bassboost">{{ $t('padEditor.fxBass') }}</option>
          </select>
        </div>

        <div class="pad-editor__divider" />

        <div class="pad-editor__ducking">
          <label class="pad-editor__check">
            <input v-model="draftDuckingEnabled" type="checkbox" />
            <span>{{ $t('padEditor.duckingEnable') }}</span>
          </label>
          <div v-if="draftDuckingEnabled" class="pad-editor__row pad-editor__row--compact">
            <label class="pad-editor__label">
              {{ $t('padEditor.duckLevel') }}
              <strong>{{ Math.round(draftDuckLevel * 100) }}%</strong>
            </label>
            <input
              v-model.number="draftDuckLevel"
              type="range"
              min="0.05"
              max="0.85"
              step="0.05"
              class="pad-editor__range"
            />
          </div>
        </div>
      </div>

      <!-- Tab 2: Randomizer / Playlist Pool -->
      <div v-else-if="activeSection === 'pool'" class="pad-editor__panel">
        <p class="pad-editor__hint">{{ $t('padEditor.poolHint') }}</p>
        <div class="pad-editor__row">
          <label class="pad-editor__label">{{ $t('padEditor.poolMode') }}</label>
          <div class="pad-editor__seg">
            <button
              type="button"
              class="pad-editor__seg-btn"
              :class="{ 'is-active': draftPoolMode === 'random' }"
              @click="draftPoolMode = 'random'"
            >
              {{ $t('padEditor.poolRandom') }}
            </button>
            <button
              type="button"
              class="pad-editor__seg-btn"
              :class="{ 'is-active': draftPoolMode === 'sequential' }"
              @click="draftPoolMode = 'sequential'"
            >
              {{ $t('padEditor.poolSequential') }}
            </button>
          </div>
        </div>

        <div class="pad-editor__pool-add">
          <select v-model="poolCandidate" class="ui-input pad-editor__select">
            <option value="">{{ $t('padEditor.poolPickExisting') }}</option>
            <option v-for="other in otherBoardSounds" :key="other.path" :value="other.path">
              {{ other.name }}
            </option>
          </select>
          <button
            type="button"
            class="ui-btn ui-btn--primary"
            :disabled="!poolCandidate"
            @click="addPoolCandidate"
          >
            {{ $t('padEditor.poolAdd') }}
          </button>
        </div>

        <ul class="pad-editor__pool-list">
          <li class="pad-editor__pool-item pad-editor__pool-item--primary">
            <span class="pad-editor__pool-name">{{ sound.name }}</span>
            <span class="pad-editor__pool-tag">{{ $t('padEditor.poolPrimary') }}</span>
          </li>
          <li v-for="(p, idx) in draftPoolPaths" :key="p" class="pad-editor__pool-item">
            <span class="pad-editor__pool-name">{{ labelForPath(p) }}</span>
            <button type="button" class="pad-editor__pool-remove" @click="removePoolPath(idx)">
              ✕
            </button>
          </li>
        </ul>
      </div>

      <!-- Tab 3: MIDI & Gamepad Triggers -->
      <div v-else class="pad-editor__panel">
        <p class="pad-editor__hint">{{ $t('padEditor.triggersHint') }}</p>

        <div class="pad-editor__trigger-row">
          <div>
            <div class="pad-editor__trigger-title">{{ $t('padEditor.midiBinding') }}</div>
            <div class="pad-editor__trigger-val">
              {{ draftMidiBinding ? formatControllerBinding(draftMidiBinding) : $t('padEditor.unbound') }}
            </div>
          </div>
          <div class="pad-editor__trigger-btns">
            <button
              type="button"
              class="ui-btn ui-btn--primary"
              @click="toggleCapture('midi')"
            >
              {{ capturing === 'midi' ? $t('padEditor.listening') : $t('padEditor.learnMidi') }}
            </button>
            <button
              v-if="draftMidiBinding"
              type="button"
              class="ui-btn ui-btn--ghost"
              @click="draftMidiBinding = ''"
            >
              {{ $t('padEditor.clear') }}
            </button>
          </div>
        </div>

        <div class="pad-editor__trigger-row">
          <div>
            <div class="pad-editor__trigger-title">{{ $t('padEditor.gamepadBinding') }}</div>
            <div class="pad-editor__trigger-val">
              {{ draftGamepadBinding ? formatControllerBinding(draftGamepadBinding) : $t('padEditor.unbound') }}
            </div>
          </div>
          <div class="pad-editor__trigger-btns">
            <button
              type="button"
              class="ui-btn ui-btn--primary"
              @click="toggleCapture('gamepad')"
            >
              {{ capturing === 'gamepad' ? $t('padEditor.listening') : $t('padEditor.learnGamepad') }}
            </button>
            <button
              v-if="draftGamepadBinding"
              type="button"
              class="ui-btn ui-btn--ghost"
              @click="draftGamepadBinding = ''"
            >
              {{ $t('padEditor.clear') }}
            </button>
          </div>
        </div>

        <div class="pad-editor__devices">
          <div>
            <strong>MIDI:</strong>
            {{ deviceStatus.midiInputs.length ? deviceStatus.midiInputs.join(', ') : $t('padEditor.noDevices') }}
          </div>
          <div>
            <strong>Gamepad:</strong>
            {{ deviceStatus.gamepads.length ? deviceStatus.gamepads.join(', ') : $t('padEditor.noDevices') }}
          </div>
        </div>
      </div>

      <div class="pad-editor__footer">
        <button type="button" class="ui-btn ui-btn--ghost" @click="close">
          {{ $t('dialog.cancel') }}
        </button>
        <button type="button" class="ui-btn ui-btn--primary" @click="saveAndClose">
          {{ $t('dialog.save') }}
        </button>
      </div>
    </div>
  </DialogField>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import type { FxPreset, PoolMode, SoundChannel } from '~/utils/db'
import {
  controllerTriggers,
  formatControllerBinding,
  type ControllerDeviceStatus,
} from '~/utils/controllerTriggers'

const appStore = useAppStore()
const jsonStore = useJsonHandelingStore()

const activeSection = ref<'audio' | 'pool' | 'triggers'>('audio')
const soundIndex = computed(() => appStore.padEditorIndex ?? -1)
const sound = computed(() => (soundIndex.value >= 0 ? jsonStore.configFile.files[soundIndex.value] ?? null : null))

const draftChannel = ref<SoundChannel>('sfx')
const draftCueStart = ref<number>(0)
const draftCueEnd = ref<number | undefined>(undefined)
const draftFadeIn = ref<number>(0)
const draftFadeOut = ref<number>(0)
const draftPlaybackRate = ref<number>(1)
const draftFxPreset = ref<FxPreset>('none')
const draftPoolPaths = ref<string[]>([])
const draftPoolMode = ref<PoolMode>('random')
const draftMidiBinding = ref('')
const draftGamepadBinding = ref('')
const draftDuckingEnabled = ref(false)
const draftDuckLevel = ref(0.25)

const poolCandidate = ref('')
const capturing = ref<'midi' | 'gamepad' | null>(null)
const deviceStatus = ref<ControllerDeviceStatus>(controllerTriggers.getStatus())
let unsubStatus: (() => void) | null = null

const otherBoardSounds = computed(() => {
  const cur = sound.value
  if (!cur) return []
  const used = new Set([cur.path, ...draftPoolPaths.value])
  return (jsonStore.configFile.files ?? []).filter((f) => !used.has(f.path))
})

function labelForPath(path: string): string {
  const found = (jsonStore.configFile.files ?? []).find((f) => f.path === path)
  return found?.name || path.replace(/^.*[\\/]/, '')
}

function hydrateFromSound() {
  const s = sound.value
  if (!s) return
  draftChannel.value = s.channel === 'bgm' ? 'bgm' : 'sfx'
  draftCueStart.value = s.cueStartSecs ?? 0
  draftCueEnd.value = s.cueEndSecs
  draftFadeIn.value = s.fadeInSecs ?? 0
  draftFadeOut.value = s.fadeOutSecs ?? 0
  draftPlaybackRate.value = s.playbackRate ?? 1
  draftFxPreset.value = s.fxPreset ?? 'none'
  draftPoolPaths.value = [...(s.poolPaths ?? [])]
  draftPoolMode.value = s.poolMode === 'sequential' ? 'sequential' : 'random'
  draftMidiBinding.value = s.midiBinding ?? ''
  draftGamepadBinding.value = s.gamepadBinding ?? ''
  draftDuckingEnabled.value = jsonStore.configFile.settings?.duckingEnabled === true
  draftDuckLevel.value = jsonStore.configFile.settings?.duckLevel ?? 0.25
}

watch(sound, () => hydrateFromSound(), { immediate: true })

function addPoolCandidate() {
  if (!poolCandidate.value) return
  if (!draftPoolPaths.value.includes(poolCandidate.value)) {
    draftPoolPaths.value.push(poolCandidate.value)
  }
  poolCandidate.value = ''
}

function removePoolPath(idx: number) {
  draftPoolPaths.value.splice(idx, 1)
}

function toggleCapture(target: 'midi' | 'gamepad') {
  if (capturing.value === target) {
    capturing.value = null
    controllerTriggers.cancelCapture()
    return
  }
  capturing.value = target
  controllerTriggers.startCapture((binding, kind) => {
    if (kind === 'midi') draftMidiBinding.value = binding
    else draftGamepadBinding.value = binding
    capturing.value = null
  })
}

function saveAndClose() {
  if (soundIndex.value >= 0) {
    jsonStore.updateSoundAudioProps(soundIndex.value, {
      channel: draftChannel.value,
      cueStartSecs: draftCueStart.value || undefined,
      cueEndSecs: draftCueEnd.value || undefined,
      fadeInSecs: draftFadeIn.value || undefined,
      fadeOutSecs: draftFadeOut.value || undefined,
      playbackRate: draftPlaybackRate.value,
      fxPreset: draftFxPreset.value,
      poolPaths: draftPoolPaths.value,
      poolMode: draftPoolMode.value,
      midiBinding: draftMidiBinding.value || undefined,
      gamepadBinding: draftGamepadBinding.value || undefined,
    })
    jsonStore.setDuckingSettings({
      duckingEnabled: draftDuckingEnabled.value,
      duckLevel: draftDuckLevel.value,
    })
  }
  close()
}

function close() {
  capturing.value = null
  controllerTriggers.cancelCapture()
  appStore.closePadEditor()
}

onMounted(() => {
  unsubStatus = controllerTriggers.onStatusChange((st) => {
    deviceStatus.value = st
  })
})

onUnmounted(() => {
  controllerTriggers.cancelCapture()
  if (unsubStatus) unsubStatus()
})
</script>
