<template>
  <DialogField
    v-if="appStore.importChooserActive"
    :title="$t('importChooser.title')"
    @close="close"
  >
    <p class="dialog-text">{{ $t('importChooser.message') }}</p>
    <div class="flex_c_h gap1 dialog-actions import-chooser-actions">
      <button v-if="!androidMode" type="button" class="import-chooser-tile" @click="choose('folders')">
        <Icons icon="folders" custom-class="import-chooser-tile__icon" />
        <span class="import-chooser-tile__label">{{ $t('importChooser.folders') }}</span>
      </button>
      <button v-else type="button" class="import-chooser-tile" @click="choose('zip')">
        <Icons icon="folders" custom-class="import-chooser-tile__icon" />
        <span class="import-chooser-tile__label">{{ $t('mobile.importZip') }}</span>
      </button>
      <button type="button" class="import-chooser-tile" @click="choose('audio')">
        <Icons icon="audio-file" custom-class="import-chooser-tile__icon" />
        <span class="import-chooser-tile__label">{{ $t('importChooser.audioFiles') }}</span>
      </button>
    </div>
  </DialogField>
</template>

<script setup lang="ts">
import { isAndroid } from '~/utils/platform'

const appStore = useAppStore()
const androidMode = computed(() => isAndroid())

const emit = defineEmits<{
  choose: [mode: 'audio' | 'folders' | 'zip']
}>()

function close() {
  appStore.setImportChooserActive(false)
}

function choose(mode: 'audio' | 'folders' | 'zip') {
  close()
  emit('choose', mode)
}
</script>