import type { PoolMode, SoundFile } from './db'

export interface PlaybackWindow {
  startSecs: number
  endSecs: number
  clipDurationSecs: number
  effectiveDurationSecs: number
  playbackRate: number
}

export function clampPlaybackRate(rate: unknown): number {
  const n = Number(rate)
  if (!Number.isFinite(n) || n <= 0) return 1
  return Math.max(0.5, Math.min(2.0, n))
}

/**
 * Computes the effective start offset, clip length, and wall-clock playback
 * duration given optional non-destructive cues and playback rate.
 */
export function computePlaybackWindow(opts: {
  durationSecs: number
  cueStartSecs?: number
  cueEndSecs?: number
  playbackRate?: number
}): PlaybackWindow {
  const total = Number.isFinite(opts.durationSecs) && opts.durationSecs > 0 ? opts.durationSecs : 0
  const rate = clampPlaybackRate(opts.playbackRate)
  const rawStart = Number(opts.cueStartSecs)
  const startSecs = Number.isFinite(rawStart) && rawStart > 0
    ? (total > 0 ? Math.min(rawStart, Math.max(0, total - 0.05)) : rawStart)
    : 0

  const rawEnd = Number(opts.cueEndSecs)
  const hasExplicitEnd = Number.isFinite(rawEnd) && rawEnd > startSecs + 0.05
  const endSecs = hasExplicitEnd
    ? (total > 0 ? Math.min(rawEnd, total) : rawEnd)
    : total

  const clipDurationSecs = endSecs > startSecs ? endSecs - startSecs : total
  const effectiveDurationSecs = clipDurationSecs > 0 ? clipDurationSecs / rate : 0

  return {
    startSecs,
    endSecs,
    clipDurationSecs,
    effectiveDurationSecs,
    playbackRate: rate,
  }
}

/**
 * Picks the next audio path for a pad that may have a randomizer/playlist pool.
 * Includes the primary `sound.path` plus any unique entries in `sound.poolPaths`.
 */
export function pickPoolTrack(
  sound: Pick<SoundFile, 'path' | 'poolPaths' | 'poolMode'>,
  lastIndex: number | undefined,
  rng: () => number = Math.random,
): { path: string; nextIndex: number; poolSize: number } {
  const pool: string[] = [sound.path]
  for (const p of sound.poolPaths ?? []) {
    if (p && !pool.includes(p)) pool.push(p)
  }
  if (pool.length <= 1) {
    return { path: sound.path, nextIndex: 0, poolSize: 1 }
  }

  const mode: PoolMode = sound.poolMode === 'sequential' ? 'sequential' : 'random'
  if (mode === 'sequential') {
    const nextIndex = lastIndex == null ? 0 : (lastIndex + 1) % pool.length
    return { path: pool[nextIndex]!, nextIndex, poolSize: pool.length }
  }

  // Random without immediate repeat when pool has >= 2 clips.
  let chosen = Math.floor(Math.max(0, Math.min(0.999999, rng())) * pool.length)
  if (lastIndex != null && chosen === lastIndex) {
    chosen = (chosen + 1 + Math.floor(Math.max(0, Math.min(0.999999, rng())) * (pool.length - 1))) % pool.length
  }
  return { path: pool[chosen]!, nextIndex: chosen, poolSize: pool.length }
}

export interface DuckingConfig {
  enabled: boolean
  duckLevel: number
  attackMs: number
  releaseMs: number
}

interface ActiveBgmTrack {
  path: string
  baseVolume: number
  currentVolume: number
}

/**
 * Coordinates smooth BGM ducking whenever one or more SFX pads play.
 * Works identically across both native Tauri Rust playback and the Web Audio shim
 * by invoking `onApplyVolume(path, volume)`.
 */
export class DuckingController {
  private activeSfx = new Set<string>()
  private activeBgm = new Map<string, ActiveBgmTrack>()
  private config: DuckingConfig
  private onApplyVolume: (path: string, volume: number) => void
  private rampTimer: ReturnType<typeof setInterval> | null = null

  constructor(
    config: DuckingConfig,
    onApplyVolume: (path: string, volume: number) => void,
  ) {
    this.config = { ...config }
    this.onApplyVolume = onApplyVolume
  }

  updateConfig(config: Partial<DuckingConfig>) {
    this.config = {
      enabled: config.enabled ?? this.config.enabled,
      duckLevel: Math.max(0.05, Math.min(0.9, config.duckLevel ?? this.config.duckLevel)),
      attackMs: Math.max(10, Math.min(2000, config.attackMs ?? this.config.attackMs)),
      releaseMs: Math.max(50, Math.min(5000, config.releaseMs ?? this.config.releaseMs)),
    }
    this.scheduleRamp()
  }

  isDuckingActive(): boolean {
    return this.config.enabled && this.activeSfx.size > 0
  }

  getTargetVolume(path: string): number | null {
    const bgm = this.activeBgm.get(path)
    if (!bgm) return null
    const mult = this.isDuckingActive() ? this.config.duckLevel : 1
    return Math.max(0, Math.min(1, bgm.baseVolume * mult))
  }

  registerPlay(path: string, channel: 'sfx' | 'bgm', baseVolume: number): number {
    const vol = Math.max(0, Math.min(1, baseVolume))
    if (channel === 'bgm') {
      const target = this.isDuckingActive() ? vol * this.config.duckLevel : vol
      this.activeBgm.set(path, { path, baseVolume: vol, currentVolume: target })
      return target
    }
    this.activeSfx.add(path)
    this.scheduleRamp()
    return vol
  }

  updateBgmBaseVolume(path: string, baseVolume: number): number {
    const vol = Math.max(0, Math.min(1, baseVolume))
    const bgm = this.activeBgm.get(path)
    if (!bgm) return vol
    bgm.baseVolume = vol
    const target = this.getTargetVolume(path) ?? vol
    bgm.currentVolume = target
    return target
  }

  registerStop(path: string) {
    const removedSfx = this.activeSfx.delete(path)
    this.activeBgm.delete(path)
    if (removedSfx) {
      this.scheduleRamp()
    }
  }

  clear() {
    this.activeSfx.clear()
    this.activeBgm.clear()
    this.stopRamp()
  }

  /** Instantly apply target volumes (used in tests or instant snaps). */
  applyImmediate() {
    this.stopRamp()
    for (const bgm of this.activeBgm.values()) {
      const target = this.getTargetVolume(bgm.path) ?? bgm.baseVolume
      if (Math.abs(bgm.currentVolume - target) > 1e-4) {
        bgm.currentVolume = target
        this.onApplyVolume(bgm.path, target)
      }
    }
  }

  private stopRamp() {
    if (this.rampTimer != null) {
      clearInterval(this.rampTimer)
      this.rampTimer = null
    }
  }

  private scheduleRamp() {
    if (this.activeBgm.size === 0) {
      this.stopRamp()
      return
    }
    const ducking = this.isDuckingActive()
    const durationMs = ducking ? this.config.attackMs : this.config.releaseMs
    const stepMs = 25
    const steps = Math.max(1, Math.round(durationMs / stepMs))

    const snapshots = [...this.activeBgm.values()].map((bgm) => ({
      bgm,
      start: bgm.currentVolume,
      target: this.getTargetVolume(bgm.path) ?? bgm.baseVolume,
    }))

    if (snapshots.every((s) => Math.abs(s.start - s.target) < 1e-3)) return

    this.stopRamp()
    let step = 0
    this.rampTimer = setInterval(() => {
      step++
      const t = Math.min(1, step / steps)
      for (const s of snapshots) {
        if (!this.activeBgm.has(s.bgm.path)) continue
        const next = s.start + (s.target - s.start) * t
        s.bgm.currentVolume = next
        this.onApplyVolume(s.bgm.path, next)
      }
      if (t >= 1) this.stopRamp()
    }, stepMs)
  }
}
