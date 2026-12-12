/**
 * Browser-only Tauri v2 runtime shim so SoundNinja boots and runs interactively
 * outside of the Tauri desktop/mobile shell (e.g. web previews).
 *
 * When real `window.__TAURI_INTERNALS__` is already injected by Tauri, this
 * module is a complete no-op.
 */

import { WebSqlEngine } from './webSqlStore'
import { deleteAudioBlob, getAllAudioBlobs, putAudioBlob } from './webAudioBlobStore'
import { computePlaybackWindow } from './padAudioFeatures'
import type { FxPreset } from './db'

type CallbackFn = (payload: unknown) => void

interface ListenerEntry {
  id: number
  event: string
  handlerId: number
}

interface PlayingTrack {
  path: string
  paused: boolean
  looping: boolean
  volume: number
  durationSecs: number
  cueStartSecs: number
  cueEndSecs?: number
  fadeInSecs: number
  fadeOutSecs: number
  playbackRate: number
  fxPreset: FxPreset
  startedAtMs: number
  offsetSecs: number
  timer: ReturnType<typeof setTimeout> | null
  audio: HTMLAudioElement | null
  gainNode: GainNode | null
  sourceNode: AudioBufferSourceNode | null
  extraNodes: AudioNode[]
}

interface DemoSoundSpec {
  id: string
  name: string
  path: string
  tabs: string[]
  durationSecs: number
  freqStart: number
  freqEnd: number
  wave: OscillatorType
  color?: string
}

const DEMO_SOUNDS: DemoSoundSpec[] = [
  {
    id: 'dmairhrn',
    name: 'Airhorn Blast',
    path: '/web/demo/airhorn_blast.wav',
    tabs: ['All', 'FX'],
    durationSecs: 1.4,
    freqStart: 440,
    freqEnd: 466,
    wave: 'sawtooth',
  },
  {
    id: 'dmrimsht',
    name: 'Rimshot',
    path: '/web/demo/rimshot.wav',
    tabs: ['All', 'FX'],
    durationSecs: 0.9,
    freqStart: 280,
    freqEnd: 110,
    wave: 'triangle',
  },
  {
    id: 'dmlvlup1',
    name: 'Level Up',
    path: '/web/demo/level_up.wav',
    tabs: ['All', 'Alerts'],
    durationSecs: 1.2,
    freqStart: 392,
    freqEnd: 784,
    wave: 'sine',
  },
  {
    id: 'dmalert1',
    name: 'Alert Chime',
    path: '/web/demo/alert_chime.wav',
    tabs: ['All', 'Alerts'],
    durationSecs: 1.1,
    freqStart: 660,
    freqEnd: 880,
    wave: 'sine',
  },
  {
    id: 'dmwhoosh',
    name: 'Whoosh',
    path: '/web/demo/whoosh.wav',
    tabs: ['All', 'FX'],
    durationSecs: 1.0,
    freqStart: 520,
    freqEnd: 160,
    wave: 'sine',
  },
  {
    id: 'dmding01',
    name: 'Success Ping',
    path: '/web/demo/success_ping.wav',
    tabs: ['All', 'Alerts'],
    durationSecs: 0.8,
    freqStart: 587,
    freqEnd: 880,
    wave: 'triangle',
  },
]

const DEMO_BY_PATH = new Map(DEMO_SOUNDS.map((d) => [d.path, d]))
const DEMO_SEED_KEY = 'sn:web-demo-seeded:v1'
const DEFAULT_PROJECTS_PATH = '/web/projects'
const DEFAULT_THEMES_PATH = '/web/themes'
const DEFAULT_APP_CONFIG_DB = '/web/app-config.db'
const DEFAULT_PROJECT_DB = `${DEFAULT_PROJECTS_PATH}/Default/project.sninja`

export function isTauriWebShimActive(): boolean {
  return typeof window !== 'undefined' && Boolean((window as unknown as Record<string, unknown>).__SN_WEB_SHIM__)
}

function generateDeterministicPeaks(seed: string, bins = 96): number[] {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const out: number[] = []
  for (let i = 0; i < bins; i++) {
    hash ^= i * 2654435761
    hash = Math.imul(hash, 16777619)
    const norm = ((hash >>> 0) % 1000) / 1000
    const env = Math.sin((i / Math.max(1, bins - 1)) * Math.PI)
    out.push(Number((0.12 + 0.82 * env * (0.45 + 0.55 * norm)).toFixed(3)))
  }
  return out
}

function createDemoAudioBuffer(ctx: AudioContext, spec: DemoSoundSpec): AudioBuffer {
  const sampleRate = ctx.sampleRate
  const length = Math.max(1, Math.floor(sampleRate * spec.durationSecs))
  const buffer = ctx.createBuffer(1, length, sampleRate)
  const data = buffer.getChannelData(0)
  let phase = 0
  for (let i = 0; i < length; i++) {
    const t = i / length
    const freq = spec.freqStart + (spec.freqEnd - spec.freqStart) * t
    phase += (2 * Math.PI * freq) / sampleRate
    const attack = Math.min(1, i / (sampleRate * 0.02))
    const release = Math.min(1, (length - i) / (sampleRate * 0.12))
    const env = attack * release * 0.28
    let sample = Math.sin(phase)
    if (spec.wave === 'sawtooth') {
      sample = 2 * ((phase / (2 * Math.PI)) % 1) - 1
    } else if (spec.wave === 'triangle') {
      sample = (2 / Math.PI) * Math.asin(Math.sin(phase))
    }
    data[i] = sample * env
  }
  return buffer
}

export function installTauriWebShim(): void {
  if (typeof window === 'undefined') return
  const win = window as unknown as Record<string, unknown>
  if (win.__TAURI_INTERNALS__) return

  win.__SN_WEB_SHIM__ = true

  const sql = new WebSqlEngine({ persist: true })
  const callbacks = new Map<number, { fn: CallbackFn; once: boolean }>()
  const listeners = new Map<string, ListenerEntry[]>()
  let nextCallbackId = 1
  let nextListenerId = 1

  // Virtual filesystem state
  const textFiles = new Map<string, string>()
  const binaryFiles = new Map<string, { url: string; file?: Blob; size: number; mtime: number; durationSecs?: number; b64?: string; decoded?: AudioBuffer }>()
  const directories = new Set<string>([DEFAULT_PROJECTS_PATH, DEFAULT_THEMES_PATH, `${DEFAULT_THEMES_PATH}/fonts`, `${DEFAULT_PROJECTS_PATH}/Default`])
  const gifCacheMap = new Map<string, { id: string; mime: string; path: string; posterPath: string }>()

  // Hydrate previously uploaded browser audio blobs from IndexedDB asynchronously.
  const hydratePromise = getAllAudioBlobs()
    .then((rows) => {
      for (const row of rows) {
        if (!row?.path || !row.blob || binaryFiles.has(row.path)) continue
        const url = URL.createObjectURL(row.blob)
        binaryFiles.set(row.path, {
          url,
          file: row.blob,
          size: row.size || row.blob.size,
          mtime: row.mtime || Date.now(),
          durationSecs: row.durationSecs,
        })
      }
    })
    .catch(() => { /* ignore IndexedDB errors */ })

  // Audio playback state
  let audioCtx: AudioContext | null = null
  let reverbImpulse: AudioBuffer | null = null
  let masterVolume = 1
  const playing = new Map<string, PlayingTrack>()

  function getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return null
    if (!audioCtx) audioCtx = new Ctor()
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {})
    }
    return audioCtx
  }

  function transformCallback(fn: CallbackFn, once = false): number {
    const id = nextCallbackId++
    callbacks.set(id, { fn, once })
    return id
  }

  function unregisterCallback(id: number): void {
    callbacks.delete(id)
  }

  function dispatchCallback(handlerId: number, data: unknown): void {
    const entry = callbacks.get(handlerId)
    if (!entry) return
    if (entry.once) callbacks.delete(handlerId)
    try {
      entry.fn(data)
    } catch (e) {
      console.error('[tauri-web-shim] callback error', e)
    }
  }

  function emitEvent(event: string, payload: unknown): void {
    const list = listeners.get(event)
    if (!list || !list.length) return
    for (const entry of list.slice()) {
      dispatchCallback(entry.handlerId, {
        event,
        id: entry.id,
        payload,
      })
    }
  }

  function removeListener(event: string, id: number): void {
    const list = listeners.get(event)
    if (!list) return
    const next = list.filter((l) => l.id !== id)
    if (next.length) listeners.set(event, next)
    else listeners.delete(event)
  }

  function currentTrackPosition(track: PlayingTrack): number {
    if (track.paused) return track.offsetSecs
    const elapsed = ((performance.now() - track.startedAtMs) / 1000) * track.playbackRate
    const pos = track.offsetSecs + elapsed
    if (track.durationSecs > 0 && track.looping) {
      return pos % track.durationSecs
    }
    return track.durationSecs > 0 ? Math.min(track.durationSecs, pos) : pos
  }

  function getPlayingSnapshot() {
    return [...playing.values()].map((t) => ({
      path: t.path,
      paused: t.paused,
      positionSecs: currentTrackPosition(t),
      looping: t.looping,
      durationSecs: t.durationSecs,
    }))
  }

  function emitPlayingChanged() {
    emitEvent('playing_changed', getPlayingSnapshot())
  }

  function getReverbImpulse(ctx: AudioContext): AudioBuffer {
    if (reverbImpulse && reverbImpulse.sampleRate === ctx.sampleRate) return reverbImpulse
    const len = Math.floor(ctx.sampleRate * 1.4)
    const buf = ctx.createBuffer(2, len, ctx.sampleRate)
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch)
      for (let i = 0; i < len; i++) {
        const decay = Math.pow(1 - i / len, 2.6)
        data[i] = (Math.random() * 2 - 1) * decay * 0.5
      }
    }
    reverbImpulse = buf
    return buf
  }

  function connectFxChain(ctx: AudioContext, input: AudioNode, output: AudioNode, preset: FxPreset): AudioNode[] {
    const nodes: AudioNode[] = []
    if (preset === 'radio') {
      const hp = ctx.createBiquadFilter()
      hp.type = 'highpass'
      hp.frequency.value = 450
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.value = 1450
      bp.Q.value = 1.6
      const comp = ctx.createDynamicsCompressor()
      comp.threshold.value = -24
      comp.ratio.value = 8
      input.connect(hp)
      hp.connect(bp)
      bp.connect(comp)
      comp.connect(output)
      nodes.push(hp, bp, comp)
      return nodes
    }
    if (preset === 'bassboost') {
      const low = ctx.createBiquadFilter()
      low.type = 'lowshelf'
      low.frequency.value = 150
      low.gain.value = 10
      input.connect(low)
      low.connect(output)
      nodes.push(low)
      return nodes
    }
    if (preset === 'echo') {
      const dry = ctx.createGain()
      dry.gain.value = 0.85
      const delay = ctx.createDelay(1.0)
      delay.delayTime.value = 0.22
      const fb = ctx.createGain()
      fb.gain.value = 0.36
      const wet = ctx.createGain()
      wet.gain.value = 0.45
      input.connect(dry)
      dry.connect(output)
      input.connect(delay)
      delay.connect(fb)
      fb.connect(delay)
      delay.connect(wet)
      wet.connect(output)
      nodes.push(dry, delay, fb, wet)
      return nodes
    }
    if (preset === 'reverb') {
      const dry = ctx.createGain()
      dry.gain.value = 0.75
      const wet = ctx.createGain()
      wet.gain.value = 0.45
      const conv = ctx.createConvolver()
      conv.buffer = getReverbImpulse(ctx)
      input.connect(dry)
      dry.connect(output)
      input.connect(conv)
      conv.connect(wet)
      wet.connect(output)
      nodes.push(dry, wet, conv)
      return nodes
    }
    input.connect(output)
    return nodes
  }

  function teardownTrackNodes(track: PlayingTrack) {
    if (track.timer) {
      clearTimeout(track.timer)
      track.timer = null
    }
    if (track.audio) {
      try {
        track.audio.pause()
      } catch { /* ignore */ }
    }
    if (track.sourceNode) {
      try {
        track.sourceNode.onended = null
        track.sourceNode.stop()
      } catch { /* ignore */ }
      track.sourceNode = null
    }
    for (const node of track.extraNodes) {
      try { node.disconnect() } catch { /* ignore */ }
    }
    track.extraNodes = []
    if (track.gainNode) {
      try { track.gainNode.disconnect() } catch { /* ignore */ }
      track.gainNode = null
    }
  }

  function stopTrack(path: string, emitFinished = false) {
    const track = playing.get(path)
    if (!track) return
    teardownTrackNodes(track)
    playing.delete(path)
    if (emitFinished) emitEvent('sound_finished', path)
    emitPlayingChanged()
  }

  function stopAllTracks() {
    const paths = [...playing.keys()]
    for (const p of paths) {
      const track = playing.get(p)
      if (track) teardownTrackNodes(track)
    }
    playing.clear()
    emitPlayingChanged()
  }

  function playWebAudioBuffer(ctx: AudioContext, buf: AudioBuffer, track: PlayingTrack) {
    const win = computePlaybackWindow({
      durationSecs: buf.duration,
      cueStartSecs: track.cueStartSecs,
      cueEndSecs: track.cueEndSecs,
      playbackRate: track.playbackRate,
    })
    track.durationSecs = win.clipDurationSecs || buf.duration

    const src = ctx.createBufferSource()
    src.buffer = buf
    src.playbackRate.value = win.playbackRate
    src.loop = track.looping
    if (track.looping && win.clipDurationSecs > 0) {
      src.loopStart = win.startSecs
      src.loopEnd = Math.min(buf.duration, win.startSecs + win.clipDurationSecs)
    }

    const gain = ctx.createGain()
    const targetGain = Math.max(0.0001, Math.min(1, track.volume * masterVolume))
    const now = ctx.currentTime
    const fadeIn = Math.max(0, Math.min(track.fadeInSecs, win.effectiveDurationSecs * 0.5))
    const fadeOut = Math.max(0, Math.min(track.fadeOutSecs, win.effectiveDurationSecs * 0.5))

    if (fadeIn > 0.01) {
      gain.gain.setValueAtTime(0.0001, now)
      gain.gain.linearRampToValueAtTime(targetGain, now + fadeIn)
    } else {
      gain.gain.setValueAtTime(targetGain, now)
    }

    if (!track.looping && fadeOut > 0.01 && win.effectiveDurationSecs > fadeOut + 0.02) {
      const fadeOutStart = now + Math.max(fadeIn, win.effectiveDurationSecs - fadeOut)
      gain.gain.setValueAtTime(targetGain, fadeOutStart)
      gain.gain.linearRampToValueAtTime(0.0001, now + win.effectiveDurationSecs)
    }

    const extra = connectFxChain(ctx, src, gain, track.fxPreset)
    gain.connect(ctx.destination)

    const startOffset = Math.min(
      Math.max(0, win.startSecs + track.offsetSecs),
      Math.max(0, buf.duration - 0.02),
    )
    const remainingClip = Math.max(0.05, win.clipDurationSecs - track.offsetSecs)

    if (track.looping) {
      src.start(0, startOffset)
    } else {
      src.start(0, startOffset, remainingClip)
    }
    track.sourceNode = src
    track.gainNode = gain
    track.extraNodes = extra
  }

  function startTrackPlayback(track: PlayingTrack) {
    teardownTrackNodes(track)
    track.paused = false
    track.startedAtMs = performance.now()

    const demo = DEMO_BY_PATH.get(track.path)
    const uploaded = binaryFiles.get(track.path)

    if (uploaded) {
      const ctx = getAudioContext()
      if (ctx && uploaded.decoded) {
        try {
          playWebAudioBuffer(ctx, uploaded.decoded, track)
          scheduleTimerEnd(track)
          return
        } catch { /* fall through to HTMLAudioElement */ }
      }
      if (ctx && uploaded.file) {
        uploaded.file
          .arrayBuffer()
          .then((ab) => ctx.decodeAudioData(ab.slice(0)))
          .then((decoded) => {
            uploaded.decoded = decoded
            uploaded.durationSecs = decoded.duration
            if (playing.get(track.path) !== track || track.paused) return
            teardownTrackNodes(track)
            playWebAudioBuffer(ctx, decoded, track)
            scheduleTimerEnd(track)
            emitPlayingChanged()
          })
          .catch(() => {
            if (playing.get(track.path) !== track || track.paused) return
            startHtmlAudioFallback(track, uploaded.url)
          })
        return
      }
      if (uploaded.url) {
        startHtmlAudioFallback(track, uploaded.url)
        return
      }
    }

    if (demo) {
      const ctx = getAudioContext()
      if (ctx) {
        try {
          const buf = createDemoAudioBuffer(ctx, demo)
          playWebAudioBuffer(ctx, buf, track)
        } catch {
          /* headless audio fallback handled by timer below */
        }
      }
    }

    scheduleTimerEnd(track)
  }

  function startHtmlAudioFallback(track: PlayingTrack, url: string) {
    const audio = track.audio || new Audio(url)
    audio.loop = track.looping
    audio.playbackRate = track.playbackRate
    audio.volume = Math.max(0, Math.min(1, track.volume * masterVolume))
    const startAt = Math.max(0, track.cueStartSecs + track.offsetSecs)
    audio.currentTime = Math.min(startAt, Math.max(0, (audio.duration || track.durationSecs) - 0.05))
    audio.onended = () => {
      if (!track.looping) stopTrack(track.path, true)
    }
    track.audio = audio
    audio.play().catch(() => {
      scheduleTimerEnd(track)
    })
    if (track.cueEndSecs && track.cueEndSecs > startAt && !track.looping) {
      scheduleTimerEnd(track)
    }
  }

  function scheduleTimerEnd(track: PlayingTrack) {
    if (track.looping) return
    const remainingClip = Math.max(0.05, track.durationSecs - track.offsetSecs)
    const remainingMs = Math.max(50, (remainingClip / track.playbackRate) * 1000)
    track.timer = setTimeout(() => {
      stopTrack(track.path, true)
    }, remainingMs)
  }

  function seedDefaultProjectIfNeeded() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage.getItem(DEMO_SEED_KEY) === '1') {
        return
      }
    } catch {
      /* ignore */
    }

    const dbUrl = 'sqlite:' + DEFAULT_PROJECT_DB
    if (sql.hasDatabase(dbUrl)) {
      const existing = sql.select<{ c: number }[]>(dbUrl, 'SELECT COUNT(*) AS c FROM sounds')
      if ((existing[0]?.c ?? 0) > 0) return
    }

    sql.load(dbUrl)
    sql.execute(dbUrl, 'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)')
    sql.execute(dbUrl, 'CREATE TABLE IF NOT EXISTS tabs (name TEXT PRIMARY KEY, color TEXT, position INTEGER, button_align TEXT)')
    sql.execute(
      dbUrl,
      'CREATE TABLE IF NOT EXISTS sounds (path TEXT PRIMARY KEY, name TEXT, volume REAL, color TEXT, global_index INTEGER, active INTEGER, sound_id TEXT, gif_id TEXT, gif_pos_x REAL, gif_pos_y REAL, added_at INTEGER, file_size INTEGER, duration_secs REAL, looping INTEGER, channel TEXT, cue_start REAL, cue_end REAL, fade_in REAL, fade_out REAL, playback_rate REAL, fx_preset TEXT, pool_paths TEXT, pool_mode TEXT, midi_binding TEXT, gamepad_binding TEXT)',
    )
    sql.execute(dbUrl, 'CREATE TABLE IF NOT EXISTS sound_tabs (sound_path TEXT, tab TEXT, tab_index INTEGER)')
    sql.execute(
      dbUrl,
      'CREATE TABLE IF NOT EXISTS separators (id TEXT PRIMARY KEY, tab TEXT, position INTEGER, name TEXT, border_color TEXT, name_color TEXT, bg_color TEXT, button_align TEXT)',
    )
    sql.execute(dbUrl, 'CREATE TABLE IF NOT EXISTS gif_blobs (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data TEXT NOT NULL, poster TEXT, byte_len INTEGER)')
    sql.execute(dbUrl, 'CREATE TABLE IF NOT EXISTS tags (id TEXT PRIMARY KEY, name TEXT, color TEXT)')
    sql.execute(dbUrl, 'CREATE TABLE IF NOT EXISTS sound_tags (sound_path TEXT, tag_id TEXT)')
    sql.execute(dbUrl, 'CREATE TABLE IF NOT EXISTS waveform_peaks (cache_key TEXT PRIMARY KEY, path TEXT, buckets INTEGER, peaks TEXT)')

    sql.execute(dbUrl, 'INSERT INTO tabs (name, color, position, button_align) VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)', [
      'FX', null, 0, null,
      'Alerts', null, 1, null,
    ])

    const now = Date.now()
    DEMO_SOUNDS.forEach((s, idx) => {
      sql.execute(
        dbUrl,
        'INSERT INTO sounds (path, sound_id, name, volume, color, global_index, active, added_at, file_size, duration_secs, looping) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)',
        [s.path, s.id, s.name, 1, s.color ?? null, idx, 0, now - (DEMO_SOUNDS.length - idx) * 1000, 48000, s.durationSecs, 0],
      )
      for (const tab of s.tabs) {
        sql.execute(dbUrl, 'INSERT INTO sound_tabs (sound_path, tab, tab_index) VALUES ($1, $2, $3)', [s.path, tab, idx])
      }
    })
    sql.execute(dbUrl, 'PRAGMA user_version = 2')

    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(DEMO_SEED_KEY, '1')
    } catch {
      /* ignore */
    }
  }

  function pickBrowserFiles(options: { multiple?: boolean; filters?: { extensions?: string[] }[] }): Promise<string[] | string | null> {
    return new Promise((resolve) => {
      if (typeof document === 'undefined') {
        resolve(null)
        return
      }
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = !!options?.multiple
      const exts = (options?.filters ?? []).flatMap((f) => f.extensions ?? [])
      if (exts.length) {
        input.accept = exts.map((e) => (e.startsWith('.') ? e : `.${e}`)).join(',')
      }
      let settled = false
      const finish = (val: string[] | string | null) => {
        if (settled) return
        settled = true
        input.remove()
        resolve(val)
      }
      input.addEventListener('change', () => {
        const files = Array.from(input.files ?? [])
        if (!files.length) {
          finish(null)
          return
        }
        const paths = files.map((file) => {
          const vpath = `/web/uploads/${Date.now()}_${file.name}`
          const url = URL.createObjectURL(file)
          const mtime = file.lastModified || Date.now()
          binaryFiles.set(vpath, {
            url,
            file,
            size: file.size,
            mtime,
          })
          // Persist uploaded audio blob in IndexedDB so it survives page reloads.
          void putAudioBlob({
            path: vpath,
            blob: file,
            name: file.name,
            mime: file.type || 'audio/mpeg',
            size: file.size,
            mtime,
          })
          return vpath
        })
        finish(options?.multiple ? paths : paths[0] ?? null)
      })
      input.addEventListener('cancel', () => finish(null))
      input.style.display = 'none'
      document.body.appendChild(input)
      input.click()
    })
  }

  function fileToBase64(file: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        const str = String(reader.result || '')
        const comma = str.indexOf(',')
        resolve(comma >= 0 ? str.slice(comma + 1) : '')
      }
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(file)
    })
  }

  function getKnownProjects(): { name: string; dbPath: string }[] {
    const out: { name: string; dbPath: string }[] = []
    const seen = new Set<string>()
    const add = (dbPath: string, name?: string) => {
      const norm = dbPath.replace(/\\/g, '/')
      if (seen.has(norm.toLowerCase())) return
      seen.add(norm.toLowerCase())
      const parts = norm.split('/').filter(Boolean)
      const derived = name || (parts.length >= 2 ? parts[parts.length - 2]! : 'Default')
      out.push({ name: derived, dbPath: norm })
    }
    add(DEFAULT_PROJECT_DB, 'Default')
    for (const dir of directories) {
      if (dir.startsWith(DEFAULT_PROJECTS_PATH + '/')) {
        const rest = dir.slice(DEFAULT_PROJECTS_PATH.length + 1)
        if (rest && !rest.includes('/')) {
          add(`${dir}/project.sninja`, rest)
        }
      }
    }
    return out
  }

  async function invoke(cmd: string, rawArgs?: Record<string, unknown>): Promise<unknown> {
    const args = rawArgs ?? {}

    // ── Event plugin ──────────────────────────────────────────────────────────
    if (cmd === 'plugin:event|listen') {
      const event = String(args.event || '')
      const handlerId = Number(args.handler)
      const id = nextListenerId++
      const list = listeners.get(event) ?? []
      list.push({ id, event, handlerId })
      listeners.set(event, list)
      return id
    }
    if (cmd === 'plugin:event|unlisten') {
      removeListener(String(args.event || ''), Number(args.eventId))
      return null
    }
    if (cmd === 'plugin:event|emit' || cmd === 'plugin:event|emit_to') {
      emitEvent(String(args.event || ''), args.payload)
      return null
    }

    // ── SQL plugin ────────────────────────────────────────────────────────────
    if (cmd === 'plugin:sql|load') {
      const db = String(args.db || '')
      if (db.toLowerCase().includes('/default/project.sninja')) {
        seedDefaultProjectIfNeeded()
      }
      return sql.load(db)
    }
    if (cmd === 'plugin:sql|execute') {
      return sql.execute(String(args.db || ''), String(args.query || ''), (args.values as unknown[]) ?? [])
    }
    if (cmd === 'plugin:sql|select') {
      return sql.select(String(args.db || ''), String(args.query || ''), (args.values as unknown[]) ?? [])
    }
    if (cmd === 'plugin:sql|close') {
      return sql.close(args.db ? String(args.db) : undefined)
    }

    // ── Core App / Window / Webview / OS / Updater / Opener / FS / Dialog ────
    if (cmd === 'plugin:app|version') return '0.8.1'
    if (cmd === 'plugin:app|name') return 'Sound Ninja'
    if (cmd === 'plugin:app|tauri_version') return '2.11.1'
    if (cmd === 'plugin:updater|check') return null
    if (cmd === 'plugin:process|relaunch' || cmd === 'plugin:process|exit') return null
    if (cmd.startsWith('plugin:opener|')) return null
    if (cmd.startsWith('plugin:window|')) {
      if (cmd.endsWith('|is_maximized')) return false
      if (cmd.endsWith('|is_minimized')) return false
      if (cmd.endsWith('|is_fullscreen')) return false
      if (cmd.endsWith('|is_visible')) return true
      if (cmd.endsWith('|is_focused')) return true
      if (cmd.endsWith('|title')) return 'Sound Ninja'
      if (cmd.endsWith('|scale_factor')) return window.devicePixelRatio || 1
      return null
    }
    if (cmd.startsWith('plugin:webview|')) return null
    if (cmd.startsWith('plugin:fs|')) {
      if (cmd.endsWith('|exists')) return false
      if (cmd.endsWith('|read_text_file')) throw new Error('File not found in web mode')
      return null
    }
    if (cmd === 'plugin:dialog|open') {
      const opts = (args.options as { directory?: boolean; multiple?: boolean; filters?: { extensions?: string[] }[] }) ?? {}
      if (opts.directory) return null
      return pickBrowserFiles(opts)
    }
    if (cmd === 'plugin:dialog|save') return null

    // ── App paths & bootstrap ────────────────────────────────────────────────
    if (cmd === 'get_default_paths') {
      return {
        projectsPath: DEFAULT_PROJECTS_PATH,
        themesPath: DEFAULT_THEMES_PATH,
        appConfigDbPath: DEFAULT_APP_CONFIG_DB,
        appSettingsJsonPath: '/web/app-settings.json',
      }
    }
    if (cmd === 'read_install_language') {
      return typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en'
    }
    if (cmd === 'set_window_chrome' || cmd === 'set_recent_projects' || cmd === 'rebuild_menu' || cmd === 'set_global_sound_hotkeys' || cmd === 'set_asio_channel_map') {
      return null
    }
    if (cmd === 'open_tool_window') {
      const spec = args.spec as { label?: string } | undefined
      if (spec?.label) {
        window.dispatchEvent(new CustomEvent('sn:web-open-tool-modal', { detail: spec.label }))
      }
      return null
    }
    if (cmd === 'open_external_url') return null

    // ── Virtual Filesystem commands ──────────────────────────────────────────
    if (cmd === 'list_projects') {
      return getKnownProjects()
    }
    if (cmd === 'make_dir_abs') {
      const p = String(args.path || '').replace(/\\/g, '/').replace(/\/+$/, '')
      if (p) directories.add(p)
      return p
    }
    if (cmd === 'make_temp_dir') {
      const dir = `/web/tmp/${Date.now()}`
      directories.add(dir)
      return dir
    }
    if (cmd === 'path_exists_abs') {
      await hydratePromise
      const p = String(args.path || '').replace(/\\/g, '/')
      if (DEMO_BY_PATH.has(p) || binaryFiles.has(p) || textFiles.has(p) || directories.has(p)) return true
      if (sql.hasDatabase('sqlite:' + p)) return true
      if (p === DEFAULT_PROJECT_DB) return true
      return false
    }
    if (cmd === 'paths_exist_abs') {
      await hydratePromise
      const list = Array.isArray(args.paths) ? args.paths : []
      return list.map((raw) => {
        const p = String(raw || '').replace(/\\/g, '/')
        return DEMO_BY_PATH.has(p) || binaryFiles.has(p) || textFiles.has(p) || sql.hasDatabase('sqlite:' + p)
      })
    }
    if (cmd === 'copy_file_to_abs') {
      const src = String(args.src || '').replace(/\\/g, '/')
      const dst = String(args.dst || '').replace(/\\/g, '/')
      if (sql.hasDatabase('sqlite:' + src)) {
        sql.copyDatabase('sqlite:' + src, 'sqlite:' + dst)
      } else if (textFiles.has(src)) {
        textFiles.set(dst, textFiles.get(src)!)
      } else if (binaryFiles.has(src)) {
        binaryFiles.set(dst, { ...binaryFiles.get(src)! })
      }
      return dst
    }
    if (cmd === 'copy_file_abs') {
      const src = String(args.src || '').replace(/\\/g, '/')
      const dstDir = String(args.dstDir || '').replace(/\\/g, '/').replace(/\/+$/, '')
      const base = src.replace(/^.*\//, '')
      const dst = `${dstDir}/${base}`
      if (binaryFiles.has(src)) binaryFiles.set(dst, { ...binaryFiles.get(src)! })
      return dst
    }
    if (cmd === 'delete_file_abs') {
      const p = String(args.path || '').replace(/\\/g, '/')
      textFiles.delete(p)
      binaryFiles.delete(p)
      sql.deleteDatabase('sqlite:' + p)
      void deleteAudioBlob(p)
      return null
    }
    if (cmd === 'delete_dir_abs') {
      const p = String(args.path || '').replace(/\\/g, '/').replace(/\/+$/, '')
      directories.delete(p)
      return null
    }
    if (cmd === 'write_text_file_abs' || cmd === 'write_text_to_uri') {
      const p = String(args.path || args.uriOrPath || '').replace(/\\/g, '/')
      textFiles.set(p, String(args.contents ?? ''))
      return null
    }
    if (cmd === 'read_text_file_abs' || cmd === 'read_text_from_uri') {
      const p = String(args.path || args.uriOrPath || '').replace(/\\/g, '/')
      if (textFiles.has(p)) return textFiles.get(p)!
      throw new Error(`Not found: ${p}`)
    }
    if (cmd === 'read_file_base64_abs') {
      const p = String(args.path || '').replace(/\\/g, '/')
      const entry = binaryFiles.get(p)
      if (entry?.b64) return entry.b64
      if (entry?.file) {
        const b64 = await fileToBase64(entry.file)
        entry.b64 = b64
        return b64
      }
      return ''
    }
    if (cmd === 'list_dir_files_abs') {
      const dir = String(args.dir || '').replace(/\\/g, '/').replace(/\/+$/, '')
      const exts = Array.isArray(args.exts) ? (args.exts as string[]).map((e) => e.toLowerCase()) : []
      const names: string[] = []
      for (const p of [...textFiles.keys(), ...binaryFiles.keys()]) {
        if (!p.startsWith(dir + '/')) continue
        const rel = p.slice(dir.length + 1)
        if (rel.includes('/')) continue
        const ext = rel.split('.').pop()?.toLowerCase() ?? ''
        if (!exts.length || exts.includes(ext)) names.push(rel)
      }
      return names
    }
    if (cmd === 'list_image_files_abs') return []
    if (cmd === 'inspect_import_drop') {
      const paths = Array.isArray(args.paths) ? (args.paths as string[]) : []
      const files = paths.map((p) => ({
        path: p,
        fileName: p.replace(/^.*[\\/]/, ''),
      }))
      return { files, folders: [], skipped: 0 }
    }
    if (cmd === 'get_sound_file_meta') {
      const paths = Array.isArray(args.paths) ? (args.paths as string[]) : []
      return paths.map((p) => {
        const b = binaryFiles.get(p)
        return {
          path: p,
          size: b?.size ?? 48000,
          mtime: b?.mtime ?? Date.now(),
        }
      })
    }
    if (cmd === 'relocate_data') return String(args.target || args.oldPath || DEFAULT_PROJECTS_PATH)
    if (cmd === 'find_files_by_names') return {}

    // ── Audio Playback Engine ────────────────────────────────────────────────
    if (cmd === 'set_output_volume') {
      const v = Number(args.volume)
      masterVolume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1
      for (const t of playing.values()) {
        if (t.audio) t.audio.volume = Math.max(0, Math.min(1, t.volume * masterVolume))
        if (t.gainNode) t.gainNode.gain.value = Math.max(0, Math.min(1, t.volume * masterVolume))
      }
      return null
    }
    if (cmd === 'set_input_volume') return null
    if (cmd === 'set_sound_volume') {
      const p = String(args.soundPath || '')
      const v = Number(args.volume)
      const t = playing.get(p)
      if (t && Number.isFinite(v)) {
        t.volume = Math.max(0, Math.min(1, v))
        if (t.audio) t.audio.volume = Math.max(0, Math.min(1, t.volume * masterVolume))
        if (t.gainNode) t.gainNode.gain.value = Math.max(0, Math.min(1, t.volume * masterVolume))
      }
      return null
    }
    if (cmd === 'play_sound') {
      await hydratePromise
      const soundPath = String(args.soundPath || '')
      const active = Boolean(args.active)
      const overlap = Boolean(args.overlap)
      const volume = typeof args.volume === 'number' ? args.volume : 1
      const looping = Boolean(args.looping)
      const cueStartSecs = typeof args.cueStartSecs === 'number' && args.cueStartSecs > 0 ? args.cueStartSecs : 0
      const cueEndSecs = typeof args.cueEndSecs === 'number' && args.cueEndSecs > cueStartSecs ? args.cueEndSecs : undefined
      const fadeInSecs = typeof args.fadeInSecs === 'number' && args.fadeInSecs > 0 ? args.fadeInSecs : 0
      const fadeOutSecs = typeof args.fadeOutSecs === 'number' && args.fadeOutSecs > 0 ? args.fadeOutSecs : 0
      const playbackRate = typeof args.playbackRate === 'number' && args.playbackRate > 0
        ? Math.max(0.5, Math.min(2.0, args.playbackRate))
        : 1
      const rawFx = String(args.fxPreset || 'none')
      const fxPreset: FxPreset = (rawFx === 'radio' || rawFx === 'reverb' || rawFx === 'echo' || rawFx === 'bassboost')
        ? rawFx
        : 'none'

      if (active) {
        stopTrack(soundPath, false)
        return 0
      }

      if (!overlap) {
        for (const p of [...playing.keys()]) {
          if (p !== soundPath) {
            const tr = playing.get(p)
            if (tr) teardownTrackNodes(tr)
            playing.delete(p)
          }
        }
      }

      const demo = DEMO_BY_PATH.get(soundPath)
      const uploaded = binaryFiles.get(soundPath)
      const rawDuration = demo?.durationSecs ?? uploaded?.durationSecs ?? 1.2
      const win = computePlaybackWindow({
        durationSecs: rawDuration,
        cueStartSecs,
        cueEndSecs,
        playbackRate,
      })

      const track: PlayingTrack = {
        path: soundPath,
        paused: false,
        looping,
        volume,
        durationSecs: win.clipDurationSecs || rawDuration,
        cueStartSecs: win.startSecs,
        cueEndSecs: cueEndSecs,
        fadeInSecs,
        fadeOutSecs,
        playbackRate: win.playbackRate,
        fxPreset,
        startedAtMs: performance.now(),
        offsetSecs: 0,
        timer: null,
        audio: null,
        gainNode: null,
        sourceNode: null,
        extraNodes: [],
      }
      playing.set(soundPath, track)
      startTrackPlayback(track)
      emitPlayingChanged()
      return win.effectiveDurationSecs || rawDuration
    }
    if (cmd === 'stop_all') {
      stopAllTracks()
      return null
    }
    if (cmd === 'pause_all') {
      for (const t of playing.values()) {
        if (!t.paused) {
          t.offsetSecs = currentTrackPosition(t)
          teardownTrackNodes(t)
          t.paused = true
        }
      }
      emitPlayingChanged()
      return null
    }
    if (cmd === 'resume_all') {
      for (const t of playing.values()) {
        if (t.paused) startTrackPlayback(t)
      }
      emitPlayingChanged()
      return null
    }
    if (cmd === 'pause_sound') {
      const t = playing.get(String(args.soundPath || ''))
      if (t && !t.paused) {
        t.offsetSecs = currentTrackPosition(t)
        teardownTrackNodes(t)
        t.paused = true
        emitPlayingChanged()
      }
      return null
    }
    if (cmd === 'resume_sound') {
      const t = playing.get(String(args.soundPath || ''))
      if (t && t.paused) {
        startTrackPlayback(t)
        emitPlayingChanged()
      }
      return null
    }
    if (cmd === 'seek_playing') {
      const soundPath = String(args.soundPath || '')
      const secs = Number(args.positionSecs ?? args.secs ?? 0)
      const t = playing.get(soundPath)
      if (t && Number.isFinite(secs)) {
        t.offsetSecs = Math.max(0, Math.min(t.durationSecs, secs))
        if (!t.paused) startTrackPlayback(t)
        emitPlayingChanged()
      }
      return null
    }
    if (cmd === 'set_playing_loop') {
      const looping = Boolean(args.looping)
      const soundPath = args.soundPath ? String(args.soundPath) : null
      for (const t of playing.values()) {
        if (!soundPath || t.path === soundPath) {
          t.looping = looping
          if (t.audio) t.audio.loop = looping
          if (t.sourceNode) t.sourceNode.loop = looping
          if (looping && t.timer) {
            clearTimeout(t.timer)
            t.timer = null
          } else if (!looping && !t.paused && !t.timer) {
            scheduleTimerEnd(t)
          }
        }
      }
      emitPlayingChanged()
      return null
    }
    if (cmd === 'get_playing_sounds') {
      return getPlayingSnapshot()
    }
    if (cmd === 'get_sound_duration') {
      const p = String(args.soundPath || '')
      return DEMO_BY_PATH.get(p)?.durationSecs ?? binaryFiles.get(p)?.durationSecs ?? 1.2
    }
    if (cmd === 'get_sound_durations') {
      const paths = Array.isArray(args.paths) ? (args.paths as string[]) : []
      return paths.map((p) => ({
        path: p,
        durationSecs: DEMO_BY_PATH.get(p)?.durationSecs ?? binaryFiles.get(p)?.durationSecs ?? 1.2,
      }))
    }
    if (cmd === 'get_file_waveform_peaks' || cmd === 'get_waveform_peaks') {
      const p = String(args.path || args.soundPath || 'wave')
      const bins = Number(args.bins) || 96
      return generateDeterministicPeaks(p, Math.min(256, Math.max(16, bins)))
    }
    if (cmd === 'is_sound_pumping') {
      const p = String(args.soundPath || args.path || '')
      const t = playing.get(p)
      return Boolean(t && !t.paused)
    }

    // ── Audio devices / cache / stems / fonts / remote / GIFs ────────────────
    if (cmd === 'get_audio_hosts') return ['Web Audio']
    if (cmd === 'get_out_devices' || cmd === 'get_out_devices_host') return ['Default Output']
    if (cmd === 'get_loopback_devices') return [{ name: 'Browser Microphone', loopback: false }]
    if (cmd === 'get_asio_device_channels') return { outputs: [], inputs: [] }
    if (cmd === 'get_cache_stats') return { cached_count: DEMO_SOUNDS.length + binaryFiles.size, total_size_bytes: 294912 }
    if (cmd === 'set_cache_config' || cmd === 'clear_sound_cache' || cmd === 'warm_sound_cache') return null
    if (cmd === 'get_stems_status') {
      return {
        available: false,
        modelReady: false,
        modelLabel: 'BS-RoFormer',
        modelSizeHint: '~158 MB',
      }
    }
    if (cmd === 'get_system_fonts') return ['Nunito', 'Caveat', 'Inter', 'Arial', 'Georgia', 'Courier New']
    if (cmd === 'get_local_ips') return [{ name: 'Browser', ip: '127.0.0.1', primary: true }]
    if (cmd === 'remote_status' || cmd === 'remote_stop') return { running: false, port: 7331, clients: 0 }
    if (cmd === 'remote_start') return { running: false, port: Number(args.port) || 7331, clients: 0 }
    if (cmd === 'remote_publish_state') return null

    if (cmd === 'gif_cache_put') {
      const id = String(args.id || '')
      const mime = String(args.mime || 'image/gif')
      const data = String(args.data || '')
      const poster = args.poster ? String(args.poster) : data
      const entry = {
        id,
        mime,
        path: `data:${mime};base64,${data}`,
        posterPath: `data:${args.poster ? 'image/png' : mime};base64,${poster}`,
      }
      gifCacheMap.set(id, entry)
      return entry
    }
    if (cmd === 'gif_cache_paths') {
      const ids = Array.isArray(args.ids) ? (args.ids as string[]) : []
      return ids.map((id) => gifCacheMap.get(id)).filter(Boolean)
    }

    if (cmd === 'http_get_text') {
      const url = String(args.url || '')
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.text()
    }
    if (cmd === 'download_url_bytes') {
      const url = String(args.url || '')
      const res = await fetch(url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = new Uint8Array(await res.arrayBuffer())
      let s = ''
      for (let i = 0; i < buf.length; i += 0x2000) {
        s += String.fromCharCode(...buf.subarray(i, i + 0x2000))
      }
      return btoa(s)
    }

    // RecordEditor graceful defaults
    if (cmd === 'get_live_record_peaks') return [0, []]
    if (cmd === 'stop_preview' || cmd === 'pause_preview' || cmd === 'resume_preview' || cmd === 'stop_recording') return ''

    return null
  }

  win.__TAURI_INTERNALS__ = {
    invoke,
    transformCallback,
    unregisterCallback,
    convertFileSrc: (filePath: string) => {
      if (filePath.startsWith('data:') || filePath.startsWith('blob:') || filePath.startsWith('http')) {
        return filePath
      }
      return binaryFiles.get(filePath)?.url ?? filePath
    },
    metadata: {
      currentWindow: { label: 'main' },
      currentWebview: { label: 'main', windowLabel: 'main' },
    },
  }

  win.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: (event: string, id: number) => removeListener(event, id),
  }

  win.__TAURI_OS_PLUGIN_INTERNALS__ = {
    platform: 'linux',
    eol: '\n',
    version: 'web',
    family: 'unix',
    arch: 'x86_64',
    exe_extension: '',
    os_type: 'linux',
  }
}
