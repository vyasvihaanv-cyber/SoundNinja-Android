import type { ProjectConfig, Separator, Settings, SoundFile, SoundTag, TabEntry } from './db'

export interface ConfigDiff {
  fullSync: boolean
  settingsUpsert: [string, string][]
  tabsChanged: boolean
  soundsDeletePaths: string[]
  soundsUpsert: SoundFile[]
  soundTabsDeletePaths: string[]
  soundTabsInsert: [string, string, number][]
  tagsChanged: boolean
  soundTagsDeletePaths: string[]
  soundTagsInsert: [string, string][]
  separatorsChanged: boolean
  hasChanges: boolean
}

export function buildSettingsRows(
  s: Settings,
  normalizeTabTransition: (v: unknown) => string,
  normalizeSortMode: (v: unknown) => string,
): [string, string][] {
  return [
    ['theme', s.theme ?? 'soundninja'],
    ['customCss', s.customCss ?? ''],
    ['stopOnRetrigger', String(s.stopOnRetrigger ?? true)],
    ['overlapSounds', String(s.overlapSounds ?? false)],
    ['showPlayer', String(s.showPlayer ?? true)],
    ['playerLarge', String(s.playerLarge ?? false)],
    ['showWaveform', String(s.showWaveform !== false)],
    ['cacheMaxSizeMib', String(s.cacheMaxSizeMib ?? 256)],
    ['cacheMaxEntryMib', String(s.cacheMaxEntryMib ?? 128)],
    ['uniformButtonHeight', String(s.uniformButtonHeight ?? false)],
    ['allowReorder', String(s.allowReorder ?? true)],
    ['gifPlayOnHover', String(s.gifPlayOnHover !== false)],
    ['preloadGifs', String(s.preloadGifs === true)],
    ['tabTransition', normalizeTabTransition(s.tabTransition)],
    ['soundHotkeys', JSON.stringify(s.soundHotkeys ?? [])],
    ['perSoundVolumeV1', String(s.perSoundVolumeV1 === true)],
    ['sortMode', normalizeSortMode(s.sortMode)],
    ['selectedTagIds', JSON.stringify(Array.isArray(s.selectedTagIds) ? s.selectedTagIds : [])],
    ['duckingEnabled', String(s.duckingEnabled === true)],
    ['duckLevel', String(s.duckLevel ?? 0.25)],
    ['duckAttackMs', String(s.duckAttackMs ?? 80)],
    ['duckReleaseMs', String(s.duckReleaseMs ?? 450)],
    ['primaryColor', s.primaryColor ?? '#00d4ff'],
    ['primaryHover', s.primaryHover ?? '#33ddff'],
    ['bg', s.bg ?? '#222831'],
    ['bg2', s.bg2 ?? '#1a1e25'],
    ['btnBg', s.btnBg ?? '#363f4d'],
    ['btnBgHover', s.btnBgHover ?? '#434e5f'],
    ['btnText', s.btnText ?? '#eeeeee'],
    ['btnTextHover', s.btnTextHover ?? '#00d4ff'],
    ['btnBorder', s.btnBorder ?? '#00d4ff'],
    ['btnBorderHover', s.btnBorderHover ?? '#33ddff'],
    ['tabBg', s.tabBg ?? '#00d4ff33'],
    ['tabBgHover', s.tabBgHover ?? '#00d4ff66'],
    ['tabText', s.tabText ?? '#eeeeee'],
    ['tabTextHover', s.tabTextHover ?? '#eeeeee'],
    ['tabBorder', s.tabBorder ?? '#00d4ff'],
    ['tabBorderHover', s.tabBorderHover ?? '#33ddff'],
  ]
}

export function soundScalarKey(f: SoundFile): string {
  return JSON.stringify([
    f.path,
    f.id || '',
    f.name,
    f.volume ?? 1,
    f.color ?? null,
    f.index ?? 0,
    f.active ? 1 : 0,
    f.gifId ?? null,
    f.gifPosX ?? 50,
    f.gifPosY ?? 50,
    f.addedAt ?? null,
    f.fileSize ?? null,
    f.durationSecs ?? null,
    f.looping ? 1 : 0,
    f.channel ?? 'sfx',
    f.cueStartSecs ?? null,
    f.cueEndSecs ?? null,
    f.fadeInSecs ?? null,
    f.fadeOutSecs ?? null,
    f.playbackRate ?? 1,
    f.fxPreset ?? 'none',
    f.poolPaths?.length ? f.poolPaths : null,
    f.poolMode ?? 'random',
    f.midiBinding ?? null,
    f.gamepadBinding ?? null,
  ])
}

function soundTabsKey(f: SoundFile): string {
  const tabs = f.tabs ?? ['All']
  const pairs = tabs.map((tab) => [tab, tab === 'All' ? f.index ?? 0 : f.tabIndexes?.[tab] ?? 0])
  return JSON.stringify(pairs)
}

function soundTagsKey(f: SoundFile): string {
  return JSON.stringify((f.tagIds ?? []).filter(Boolean))
}

function tabsKey(list: TabEntry[]): string {
  return JSON.stringify(list.map((t, i) => [t.name, t.color ?? null, i, t.buttonAlign ?? null]))
}

function tagsKey(list: SoundTag[]): string {
  return JSON.stringify(list.map((t) => [t.id, t.name ?? '', t.color || '#00d4ff']))
}

function separatorsKey(list: Separator[]): string {
  return JSON.stringify(
    list.map((sep) => [
      sep.id,
      sep.tab,
      sep.position,
      sep.name ?? null,
      sep.borderColor ?? null,
      sep.nameColor ?? null,
      sep.bgColor ?? null,
      sep.buttonAlign ?? null,
    ]),
  )
}

export function computeConfigDiff(
  prev: ProjectConfig | null | undefined,
  next: ProjectConfig,
  normalizeTabTransition: (v: unknown) => string,
  normalizeSortMode: (v: unknown) => string,
): ConfigDiff {
  if (!prev) {
    return {
      fullSync: true,
      settingsUpsert: buildSettingsRows(next.settings, normalizeTabTransition, normalizeSortMode),
      tabsChanged: true,
      soundsDeletePaths: [],
      soundsUpsert: next.files ?? [],
      soundTabsDeletePaths: [],
      soundTabsInsert: [],
      tagsChanged: true,
      soundTagsDeletePaths: [],
      soundTagsInsert: [],
      separatorsChanged: true,
      hasChanges: true,
    }
  }

  const prevSettingsMap = new Map(buildSettingsRows(prev.settings, normalizeTabTransition, normalizeSortMode))
  const nextSettingsRows = buildSettingsRows(next.settings, normalizeTabTransition, normalizeSortMode)
  const settingsUpsert = nextSettingsRows.filter(([k, v]) => prevSettingsMap.get(k) !== v)

  const tabsChanged = tabsKey(prev.tabList ?? []) !== tabsKey(next.tabList ?? [])
  const tagsChanged = tagsKey(prev.tags ?? []) !== tagsKey(next.tags ?? [])
  const separatorsChanged = separatorsKey(prev.separators ?? []) !== separatorsKey(next.separators ?? [])

  const prevByPath = new Map((prev.files ?? []).map((f) => [f.path, f]))
  const nextByPath = new Map((next.files ?? []).map((f) => [f.path, f]))

  const soundsDeletePaths: string[] = []
  const soundTabsDeletePaths: string[] = []
  const soundTagsDeletePaths: string[] = []

  for (const prevFile of prev.files ?? []) {
    if (!nextByPath.has(prevFile.path)) {
      soundsDeletePaths.push(prevFile.path)
      soundTabsDeletePaths.push(prevFile.path)
      soundTagsDeletePaths.push(prevFile.path)
    }
  }

  const soundsUpsert: SoundFile[] = []
  const soundTabsInsert: [string, string, number][] = []
  const soundTagsInsert: [string, string][] = []

  for (const nextFile of next.files ?? []) {
    const prevFile = prevByPath.get(nextFile.path)
    if (!prevFile || soundScalarKey(prevFile) !== soundScalarKey(nextFile)) {
      soundsUpsert.push(nextFile)
    }
    if (!prevFile || soundTabsKey(prevFile) !== soundTabsKey(nextFile)) {
      if (prevFile) soundTabsDeletePaths.push(nextFile.path)
      for (const tab of nextFile.tabs ?? ['All']) {
        const tabIdx = tab === 'All' ? nextFile.index ?? 0 : nextFile.tabIndexes?.[tab] ?? 0
        soundTabsInsert.push([nextFile.path, tab, tabIdx])
      }
    }
    if (!prevFile || soundTagsKey(prevFile) !== soundTagsKey(nextFile)) {
      if (prevFile) soundTagsDeletePaths.push(nextFile.path)
      for (const tagId of nextFile.tagIds ?? []) {
        if (tagId) soundTagsInsert.push([nextFile.path, tagId])
      }
    }
  }

  const hasChanges =
    settingsUpsert.length > 0 ||
    tabsChanged ||
    soundsDeletePaths.length > 0 ||
    soundsUpsert.length > 0 ||
    soundTabsDeletePaths.length > 0 ||
    soundTabsInsert.length > 0 ||
    tagsChanged ||
    soundTagsDeletePaths.length > 0 ||
    soundTagsInsert.length > 0 ||
    separatorsChanged

  return {
    fullSync: false,
    settingsUpsert,
    tabsChanged,
    soundsDeletePaths,
    soundsUpsert,
    soundTabsDeletePaths,
    soundTabsInsert,
    tagsChanged,
    soundTagsDeletePaths,
    soundTagsInsert,
    separatorsChanged,
    hasChanges,
  }
}
