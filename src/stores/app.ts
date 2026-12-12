import { defineStore } from 'pinia'
import { tt } from '~/utils/tt'
import { useJsonHandelingStore } from './jsonHandeling'
import type { ImportReviewState } from '~/utils/importReview'

interface ContextMenuState {
  visible: boolean
  x: number
  y: number
  type: 'tab' | 'sound' | 'separator' | 'board' | null
  targetName: string
  targetIndex: number
}

const SPLIT_LAYOUT_KEY = 'sn:split-doc-layout:v1'

function loadSplitLayout(): { open: boolean; side: 'left' | 'right'; widthPct: number } {
  try {
    if (typeof localStorage === 'undefined') return { open: false, side: 'right', widthPct: 42 }
    const raw = localStorage.getItem(SPLIT_LAYOUT_KEY)
    if (!raw) return { open: false, side: 'right', widthPct: 42 }
    const parsed = JSON.parse(raw)
    return {
      open: Boolean(parsed?.open),
      side: parsed?.side === 'left' ? 'left' : 'right',
      widthPct: Math.max(24, Math.min(72, Number(parsed?.widthPct) || 42)),
    }
  } catch {
    return { open: false, side: 'right', widthPct: 42 }
  }
}

function saveSplitLayout(open: boolean, side: 'left' | 'right', widthPct: number) {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(SPLIT_LAYOUT_KEY, JSON.stringify({ open, side, widthPct }))
  } catch { /* ignore */ }
}

const initialSplit = loadSplitLayout()

export const useAppStore = defineStore('app', {
  state: () => ({
    navbar: ['add', 'project', 'filter', 'script', 'settings', 'about'] as string[],
    filterPanelOpen: false,
    selectedTagIds: [] as string[],
    currentTab: 'All',
    activeOverlay: null as 'settings' | 'about' | null,
    activeToolModal: null as 'record-editor' | 'theme-creator' | 'playing-list' | null,
    splitDocOpen: initialSplit.open,
    splitDocSide: initialSplit.side as 'left' | 'right',
    splitDocWidthPct: initialSplit.widthPct,
    padEditorIndex: null as number | null,
    reorderMode: false,
    pendingSettingsTab: null as string | null,
    /** Scroll target inside a settings tab (e.g. 'klipyApi'). */
    pendingSettingsSection: null as string | null,
    /** Prefill Settings → Hotkeys with this sound id (context-menu assign). */
    pendingHotkeySoundId: null as string | null,
    PopupActive: { active: false, type: 'addTab' } as { active: boolean; type: string },
    RenameContent: '',
    ErrorMessage: '',
    ErrorActive: false,
    Searchbar: {
      SearchbarActive: false,
      SearchbarContent: '',
    },
    importChooserActive: false,
    importReview: null as ImportReviewState | null,
    dropActive: false,
    selectProjectActive: false,
    relinkActive: false,
    multiSelectActive: false,
    selectedSoundPaths: [] as string[],
    /** Last non-shift click in multi-select; Shift+click ranges from here. */
    selectionAnchorPath: null as string | null,
    draggingSoundIndex: null as number | null,
    draggingTabName: null as string | null,
    /** Sound array index whose GIF picker is open, or null. */
    gifPickerIndex: null as number | null,
    contextMenu: {
      visible: false,
      x: 0,
      y: 0,
      type: null,
      targetName: '',
      targetIndex: -1,
    } as ContextMenuState,
  }),

  actions: {
    setPopupActive({ active, type }: { active: boolean; type: string }) {
      this.PopupActive.active = active
      this.PopupActive.type = type
    },

    setRenameContent({ name }: { name: string }) {
      const jsonStore = useJsonHandelingStore()
      // Groups may clear the name (empty → untitled placeholder).
      if (name === '' && this.PopupActive.type !== 'renameGroup') {
        this.ErrorMessage = tt('rename.emptyField')
        return
      }
      this.RenameContent = name
      this.ErrorMessage = ''
      if (this.PopupActive.type === 'addTab') {
        jsonStore.addTab(name)
      } else if (this.PopupActive.type === 'renameTab') {
        jsonStore.renameTab(this.contextMenu.targetName, name)
        if (this.currentTab === this.contextMenu.targetName) {
          this.currentTab = name
        }
      } else if (this.PopupActive.type === 'renameSound') {
        jsonStore.renameSound(this.contextMenu.targetIndex, name)
      } else if (this.PopupActive.type === 'renameGroup') {
        jsonStore.updateSeparator(this.contextMenu.targetName, { name })
        return
      }
      jsonStore.writeConfig()
    },

    setErrorActive(val: string | boolean) {
      if (val === false || val === '') {
        this.ErrorActive = false
        this.ErrorMessage = ''
      } else {
        this.ErrorActive = true
        this.ErrorMessage = String(val)
      }
    },

    setSearchOpen(val: boolean) {
      this.Searchbar.SearchbarActive = val
    },

    setSearchContent(val: string) {
      this.Searchbar.SearchbarContent = val
    },

    setFilterPanelOpen(val: boolean) {
      this.filterPanelOpen = val
    },

    toggleFilterPanel() {
      this.filterPanelOpen = !this.filterPanelOpen
    },

    /** Load persisted tag filter without writing the project. */
    hydrateSelectedTagIds(ids: string[]) {
      this.selectedTagIds = [...ids]
    },

    setSelectedTagIds(ids: string[]) {
      this.selectedTagIds = [...ids]
      const jsonStore = useJsonHandelingStore()
      jsonStore.persistSelectedTagIds(this.selectedTagIds)
    },

    toggleSelectedTag(id: string) {
      const i = this.selectedTagIds.indexOf(id)
      if (i === -1) this.selectedTagIds.push(id)
      else this.selectedTagIds.splice(i, 1)
      const jsonStore = useJsonHandelingStore()
      jsonStore.persistSelectedTagIds([...this.selectedTagIds])
    },

    clearBoardFilters() {
      this.Searchbar.SearchbarContent = ''
      this.selectedTagIds = []
      const jsonStore = useJsonHandelingStore()
      jsonStore.persistSelectedTagIds([])
      jsonStore.setSortMode('user')
      jsonStore.applyBoardFilter('')
    },

    setSelectProjectActive(val: boolean) {
      this.selectProjectActive = val
    },

    setRelinkActive(val: boolean) {
      this.relinkActive = val
    },

    setCurrentTab(val: string) {
      this.currentTab = val
      this.selectionAnchorPath = null
    },

    setActiveOverlay(val: 'settings' | 'about' | null) {
      this.activeOverlay = val
    },

    openToolModal(tool: 'record-editor' | 'theme-creator' | 'playing-list') {
      this.activeToolModal = tool
    },

    closeToolModal() {
      this.activeToolModal = null
    },

    setReorderMode(val: boolean) {
      this.reorderMode = !!val
    },

    toggleReorderMode() {
      this.reorderMode = !this.reorderMode
    },

    openSettingsTab(tab: string, section?: string) {
      this.activeOverlay = 'settings'
      this.pendingSettingsTab = tab
      this.pendingSettingsSection = section ?? null
    },

    consumePendingSettingsTab(): string | null {
      const t = this.pendingSettingsTab
      this.pendingSettingsTab = null
      return t
    },

    consumePendingSettingsSection(): string | null {
      const s = this.pendingSettingsSection
      this.pendingSettingsSection = null
      return s
    },

    consumePendingHotkeySoundId(): string | null {
      const id = this.pendingHotkeySoundId
      this.pendingHotkeySoundId = null
      return id
    },

    setImportReview(state: ImportReviewState | null) {
      this.importReview = state
    },

    clearImportReview() {
      this.importReview = null
    },

    setDropActive(val: boolean) {
      this.dropActive = !!val
    },

    setImportChooserActive(val: boolean) {
      this.importChooserActive = val
    },

    setMultiSelectActive(val: boolean) {
      this.multiSelectActive = val
      if (!val) {
        this.selectedSoundPaths = []
        this.selectionAnchorPath = null
      }
    },

    toggleMultiSelectActive() {
      this.setMultiSelectActive(!this.multiSelectActive)
    },

    toggleSoundSelection(path: string) {
      const i = this.selectedSoundPaths.indexOf(path)
      if (i === -1) this.selectedSoundPaths.push(path)
      else this.selectedSoundPaths.splice(i, 1)
      this.selectionAnchorPath = path
    },

    selectSoundRange(paths: string[]) {
      if (!paths.length) return
      const set = new Set(this.selectedSoundPaths)
      for (const p of paths) set.add(p)
      this.selectedSoundPaths = [...set]
    },

    setSelectionAnchor(path: string | null) {
      this.selectionAnchorPath = path
    },

    clearSoundSelection() {
      this.selectedSoundPaths = []
      this.selectionAnchorPath = null
    },

    setDraggingSoundIndex(idx: number | null) {
      this.draggingSoundIndex = idx
    },

    setDraggingTabName(name: string | null) {
      this.draggingTabName = name
    },

    openContextMenu({
      x, y, type, targetName, targetIndex,
    }: { x: number; y: number; type: 'tab' | 'sound' | 'separator' | 'board'; targetName: string; targetIndex: number }) {
      this.contextMenu = { visible: true, x, y, type, targetName, targetIndex }
    },

    closeContextMenu() {
      this.contextMenu.visible = false
    },

    openGifPicker(targetIndex: number) {
      this.gifPickerIndex = targetIndex
    },

    closeGifPicker() {
      this.gifPickerIndex = null
    },

    openPadEditor(targetIndex: number) {
      this.padEditorIndex = targetIndex
    },

    closePadEditor() {
      this.padEditorIndex = null
    },

    setSplitDocOpen(val: boolean) {
      this.splitDocOpen = !!val
      saveSplitLayout(this.splitDocOpen, this.splitDocSide, this.splitDocWidthPct)
    },

    toggleSplitDocOpen() {
      this.setSplitDocOpen(!this.splitDocOpen)
    },

    toggleSplitDocSide() {
      this.splitDocSide = this.splitDocSide === 'right' ? 'left' : 'right'
      saveSplitLayout(this.splitDocOpen, this.splitDocSide, this.splitDocWidthPct)
    },

    setSplitDocWidthPct(pct: number) {
      this.splitDocWidthPct = Math.max(24, Math.min(72, Math.round(pct)))
      saveSplitLayout(this.splitDocOpen, this.splitDocSide, this.splitDocWidthPct)
    },
  },
})
