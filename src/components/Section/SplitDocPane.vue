<template>
  <aside
    class="split-doc"
    :class="{ 'split-doc--dragging': draggingFile }"
    @dragover.prevent="onDragOver"
    @dragleave="onDragLeave"
    @drop.prevent="onDropFile"
  >
    <header class="split-doc__header">
      <div class="split-doc__title-group">
        <Icons icon="script" custom-class="split-doc__title-icon" />
        <span class="split-doc__filename" :title="docName || $t('splitDoc.title')">
          {{ docName || $t('splitDoc.title') }}
        </span>
      </div>
      <div class="split-doc__actions">
        <button
          type="button"
          class="split-doc__btn split-doc__btn--accent"
          :title="$t('splitDoc.openFile')"
          @click="triggerFilePicker"
        >
          {{ $t('splitDoc.openFile') }}
        </button>
        <button
          type="button"
          class="split-doc__btn"
          :title="$t('splitDoc.loadSample')"
          @click="loadSampleScript"
        >
          {{ $t('splitDoc.sample') }}
        </button>
        <button
          v-if="isTextKind"
          type="button"
          class="split-doc__btn"
          :class="{ 'is-active': editing }"
          :title="$t('splitDoc.editToggle')"
          @click="editing = !editing"
        >
          {{ editing ? $t('splitDoc.preview') : $t('splitDoc.edit') }}
        </button>
        <template v-if="isTextKind">
          <button
            type="button"
            class="split-doc__btn split-doc__btn--sq"
            :aria-label="$t('splitDoc.fontSmaller')"
            @click="adjustFont(-1)"
          >
            A-
          </button>
          <button
            type="button"
            class="split-doc__btn split-doc__btn--sq"
            :aria-label="$t('splitDoc.fontLarger')"
            @click="adjustFont(1)"
          >
            A+
          </button>
        </template>
        <button
          type="button"
          class="split-doc__btn split-doc__btn--sq"
          :title="$t('splitDoc.swapSide')"
          :aria-label="$t('splitDoc.swapSide')"
          @click="appStore.toggleSplitDocSide()"
        >
          ⇄
        </button>
        <button
          type="button"
          class="split-doc__btn split-doc__btn--sq"
          :title="$t('splitDoc.close')"
          :aria-label="$t('splitDoc.close')"
          @click="appStore.setSplitDocOpen(false)"
        >
          ✕
        </button>
      </div>
      <input
        ref="fileInputRef"
        type="file"
        class="split-doc__file-input"
        accept=".pdf,.txt,.md,.markdown,.fountain,.docx,.srt,.vtt,.csv,.json,.png,.jpg,.jpeg,.webp,.svg"
        @change="onFilePicked"
      />
    </header>

    <div v-if="isTextKind && hasDocument" class="split-doc__subbar">
      <div class="split-doc__search">
        <input
          v-model="searchQuery"
          type="text"
          class="split-doc__search-input"
          :placeholder="$t('splitDoc.searchPlaceholder')"
          @keydown.enter.prevent="jumpMatch(1)"
        />
        <span v-if="searchQuery.trim()" class="split-doc__search-count">
          {{ matchIndices.length ? `${activeMatchPos + 1}/${matchIndices.length}` : '0/0' }}
        </span>
        <button
          v-if="matchIndices.length"
          type="button"
          class="split-doc__btn split-doc__btn--sq"
          @click="jumpMatch(-1)"
        >
          ‹
        </button>
        <button
          v-if="matchIndices.length"
          type="button"
          class="split-doc__btn split-doc__btn--sq"
          @click="jumpMatch(1)"
        >
          ›
        </button>
      </div>

      <div class="split-doc__cue-insert">
        <select v-model="selectedCuePad" class="split-doc__select" @change="onInsertCue">
          <option value="">{{ $t('splitDoc.insertCue') }}</option>
          <option v-for="pad in boardPads" :key="pad.id || pad.path" :value="pad.name">
            {{ pad.name }}
          </option>
        </select>
      </div>
    </div>

    <div class="split-doc__body" ref="bodyRef">
      <div v-if="loadError" class="split-doc__error">{{ loadError }}</div>

      <div v-if="!hasDocument" class="split-doc__empty">
        <p class="split-doc__empty-title">{{ $t('splitDoc.emptyTitle') }}</p>
        <p class="split-doc__empty-desc">{{ $t('splitDoc.emptyHint') }}</p>
        <div class="split-doc__empty-actions">
          <button type="button" class="ui-btn ui-btn--primary" @click="triggerFilePicker">
            {{ $t('splitDoc.openFile') }}
          </button>
          <button type="button" class="ui-btn ui-btn--ghost" @click="loadSampleScript">
            {{ $t('splitDoc.loadSample') }}
          </button>
          <button type="button" class="ui-btn ui-btn--ghost" @click="createBlankScript">
            {{ $t('splitDoc.newScript') }}
          </button>
        </div>
      </div>

      <iframe
        v-else-if="docKind === 'pdf' && blobUrl"
        :src="blobUrl"
        class="split-doc__pdf"
        :title="docName || 'PDF'"
      />

      <div v-else-if="docKind === 'image' && blobUrl" class="split-doc__image-wrap">
        <img :src="blobUrl" :alt="docName" class="split-doc__image" />
      </div>

      <textarea
        v-else-if="editing"
        v-model="docText"
        class="split-doc__editor"
        :style="{ fontSize: fontSizePx + 'px' }"
        :placeholder="$t('splitDoc.editorPlaceholder')"
        @input="scheduleSaveText"
      />

      <div
        v-else
        class="split-doc__script"
        :style="{ fontSize: fontSizePx + 'px' }"
      >
        <div
          v-for="(line, idx) in parsedLines"
          :key="line.lineNumber"
          :data-script-line="idx"
          class="split-doc__line"
          :class="[
            'split-doc__line--' + line.kind,
            {
              'is-bookmarked': bookmarkedLine === idx,
              'is-match': matchSet.has(idx),
              'is-active-match': activeMatchLine === idx,
            },
          ]"
          @click="bookmarkedLine = bookmarkedLine === idx ? null : idx"
        >
          <span class="split-doc__linenum">{{ line.lineNumber }}</span>
          <span class="split-doc__linetext">
            <template v-for="(seg, sIdx) in line.segments" :key="sIdx">
              <button
                v-if="seg.type === 'cue'"
                type="button"
                class="split-doc__cue-btn"
                :class="{
                  'is-matched': hasPadNamed(seg.cueName),
                  'is-playing': isPadPlaying(seg.cueName),
                }"
                :title="$t('splitDoc.triggerCueHint', { name: seg.cueName || '' })"
                @click.stop="triggerCue(seg.cueName)"
              >
                ▶ {{ seg.cueName }}
              </button>
              <span v-else>{{ seg.text }}</span>
            </template>
          </span>
        </div>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  SAMPLE_DRAMA_SCRIPT,
  detectDocKind,
  extractDocxText,
  findScriptMatches,
  parseScriptLines,
  type SplitDocKind,
} from '~/utils/docParser'
import { getDocBlob, putDocBlob } from '~/utils/webAudioBlobStore'

const ACTIVE_DOC_ID = 'active-split-doc'
const FONT_KEY = 'sn:split-doc-font:v1'

const appStore = useAppStore()
const jsonStore = useJsonHandelingStore()

const fileInputRef = ref<HTMLInputElement | null>(null)
const bodyRef = ref<HTMLElement | null>(null)
const docName = ref('')
const docKind = ref<SplitDocKind>('script')
const docText = ref('')
const blobUrl = ref('')
const editing = ref(false)
const draggingFile = ref(false)
const loadError = ref('')
const searchQuery = ref('')
const activeMatchPos = ref(0)
const bookmarkedLine = ref<number | null>(null)
const selectedCuePad = ref('')
const fontSizePx = ref(15)

let saveTextTimer: ReturnType<typeof setTimeout> | null = null

const isTextKind = computed(() => docKind.value === 'script' || docKind.value === 'markdown' || docKind.value === 'docx')
const hasDocument = computed(() => Boolean(docName.value || docText.value || blobUrl.value))
const boardPads = computed(() => jsonStore.configFile?.files ?? [])

const parsedLines = computed(() => parseScriptLines(docText.value, docKind.value))
const matchIndices = computed(() => findScriptMatches(parsedLines.value, searchQuery.value))
const matchSet = computed(() => new Set(matchIndices.value))
const activeMatchLine = computed(() =>
  matchIndices.value.length ? matchIndices.value[activeMatchPos.value % matchIndices.value.length] : -1,
)

watch(searchQuery, () => {
  activeMatchPos.value = 0
  scrollToActiveMatch()
})

function scrollToActiveMatch() {
  const line = activeMatchLine.value
  if (line < 0 || !bodyRef.value) return
  nextTick(() => {
    const el = bodyRef.value?.querySelector(`[data-script-line="${line}"]`) as HTMLElement | null
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  })
}

function jumpMatch(delta: number) {
  const len = matchIndices.value.length
  if (!len) return
  activeMatchPos.value = (activeMatchPos.value + delta + len) % len
  scrollToActiveMatch()
}

function adjustFont(delta: number) {
  fontSizePx.value = Math.max(11, Math.min(26, fontSizePx.value + delta))
  try {
    localStorage.setItem(FONT_KEY, String(fontSizePx.value))
  } catch { /* ignore */ }
}

function findPadByCueName(name: string | undefined) {
  const needle = String(name || '').trim().toLowerCase()
  if (!needle) return null
  const files = boardPads.value
  return (
    files.find((f) => f.name.trim().toLowerCase() === needle || f.id.toLowerCase() === needle) ??
    files.find((f) => f.name.trim().toLowerCase().includes(needle)) ??
    null
  )
}

function hasPadNamed(name: string | undefined): boolean {
  return Boolean(findPadByCueName(name))
}

function isPadPlaying(name: string | undefined): boolean {
  return Boolean(findPadByCueName(name)?.active)
}

function triggerCue(name: string | undefined) {
  if (!name) return
  window.dispatchEvent(new CustomEvent('sn:play-sound-name', { detail: name }))
}

function onInsertCue() {
  const padName = selectedCuePad.value
  selectedCuePad.value = ''
  if (!padName) return
  const tag = `[SFX: ${padName}]`
  docText.value = docText.value ? `${docText.value.replace(/\s*$/, '')}\n${tag}\n` : `${tag}\n`
  if (!docName.value) {
    docName.value = 'Script.txt'
    docKind.value = 'script'
  }
  scheduleSaveText()
}

function revokeBlobUrl() {
  if (blobUrl.value) {
    URL.revokeObjectURL(blobUrl.value)
    blobUrl.value = ''
  }
}

function triggerFilePicker() {
  fileInputRef.value?.click()
}

async function loadFile(file: File) {
  loadError.value = ''
  const kind = detectDocKind(file.name, file.type)
  docName.value = file.name
  docKind.value = kind
  bookmarkedLine.value = null
  editing.value = false

  if (kind === 'pdf' || kind === 'image') {
    revokeBlobUrl()
    blobUrl.value = URL.createObjectURL(file)
    docText.value = ''
    await putDocBlob({
      id: ACTIVE_DOC_ID,
      name: file.name,
      mime: file.type || (kind === 'pdf' ? 'application/pdf' : 'image/png'),
      kind,
      blob: file,
      updatedAt: Date.now(),
    })
    return
  }

  revokeBlobUrl()
  if (kind === 'docx') {
    try {
      const ab = await file.arrayBuffer()
      docText.value = await extractDocxText(ab)
    } catch (e) {
      loadError.value = String(e)
      docText.value = ''
      return
    }
  } else {
    docText.value = await file.text()
  }
  await persistTextDoc()
}

function onFilePicked(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void loadFile(file)
}

function onDragOver() {
  draggingFile.value = true
}

function onDragLeave() {
  draggingFile.value = false
}

function onDropFile(e: DragEvent) {
  draggingFile.value = false
  const file = e.dataTransfer?.files?.[0]
  if (file) void loadFile(file)
}

function loadSampleScript() {
  loadError.value = ''
  revokeBlobUrl()
  docName.value = 'Midnight_Broadcast_Script.fountain'
  docKind.value = 'script'
  docText.value = SAMPLE_DRAMA_SCRIPT
  editing.value = false
  bookmarkedLine.value = null
  void persistTextDoc()
}

function createBlankScript() {
  loadError.value = ''
  revokeBlobUrl()
  docName.value = 'Drama_Script.txt'
  docKind.value = 'script'
  docText.value = ''
  editing.value = true
  bookmarkedLine.value = null
  void persistTextDoc()
}

async function persistTextDoc() {
  await putDocBlob({
    id: ACTIVE_DOC_ID,
    name: docName.value || 'Script.txt',
    mime: 'text/plain',
    kind: docKind.value,
    text: docText.value,
    updatedAt: Date.now(),
  })
}

function scheduleSaveText() {
  if (saveTextTimer) clearTimeout(saveTextTimer)
  saveTextTimer = setTimeout(() => {
    saveTextTimer = null
    void persistTextDoc()
  }, 300)
}

onMounted(async () => {
  try {
    const savedFont = Number(localStorage.getItem(FONT_KEY))
    if (Number.isFinite(savedFont) && savedFont >= 11 && savedFont <= 26) {
      fontSizePx.value = savedFont
    }
  } catch { /* ignore */ }

  const stored = await getDocBlob(ACTIVE_DOC_ID).catch(() => null)
  if (!stored) return
  docName.value = stored.name || ''
  docKind.value = stored.kind || 'script'
  if ((stored.kind === 'pdf' || stored.kind === 'image') && stored.blob) {
    blobUrl.value = URL.createObjectURL(stored.blob)
  } else if (typeof stored.text === 'string') {
    docText.value = stored.text
  }
})

onUnmounted(() => {
  if (saveTextTimer) clearTimeout(saveTextTimer)
  revokeBlobUrl()
})
</script>
