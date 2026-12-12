import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { DuckingController, computePlaybackWindow, pickPoolTrack } from './padAudioFeatures.ts'

describe('computePlaybackWindow', () => {
  it('computes effective duration with cues and playbackRate', () => {
    const win = computePlaybackWindow({
      durationSecs: 10,
      cueStartSecs: 2,
      cueEndSecs: 6,
      playbackRate: 2.0,
    })
    assert.equal(win.startSecs, 2)
    assert.equal(win.endSecs, 6)
    assert.equal(win.clipDurationSecs, 4)
    assert.equal(win.effectiveDurationSecs, 2)
    assert.equal(win.playbackRate, 2)
  })

  it('clamps extreme playback rates safely', () => {
    const slow = computePlaybackWindow({ durationSecs: 4, playbackRate: 0.1 })
    assert.equal(slow.playbackRate, 0.5)
    assert.equal(slow.effectiveDurationSecs, 8)
    const fast = computePlaybackWindow({ durationSecs: 4, playbackRate: 9 })
    assert.equal(fast.playbackRate, 2.0)
    assert.equal(fast.effectiveDurationSecs, 2)
  })
})

describe('pickPoolTrack', () => {
  it('cycles sequentially through primary + poolPaths', () => {
    const pad = { path: '/a.wav', poolPaths: ['/b.wav', '/c.wav'], poolMode: 'sequential' as const }
    const r0 = pickPoolTrack(pad, undefined)
    assert.equal(r0.path, '/a.wav')
    const r1 = pickPoolTrack(pad, r0.nextIndex)
    assert.equal(r1.path, '/b.wav')
    const r2 = pickPoolTrack(pad, r1.nextIndex)
    assert.equal(r2.path, '/c.wav')
    const r3 = pickPoolTrack(pad, r2.nextIndex)
    assert.equal(r3.path, '/a.wav')
  })

  it('avoids immediate repeats in random mode when pool has multiple clips', () => {
    const pad = { path: '/a.wav', poolPaths: ['/b.wav'], poolMode: 'random' as const }
    // Deterministic rng returning 0 would pick index 0 again, so must step to index 1.
    const r1 = pickPoolTrack(pad, 0, () => 0)
    assert.equal(r1.nextIndex, 1)
    assert.equal(r1.path, '/b.wav')
  })
})

describe('DuckingController', () => {
  it('ducks active BGM tracks when an SFX plays and restores after all SFX finish', () => {
    const applied: [string, number][] = []
    const ctrl = new DuckingController(
      { enabled: true, duckLevel: 0.25, attackMs: 50, releaseMs: 100 },
      (p, v) => applied.push([p, Number(v.toFixed(3))]),
    )

    const bgmStart = ctrl.registerPlay('/bgm.mp3', 'bgm', 0.8)
    assert.equal(bgmStart, 0.8)
    assert.equal(ctrl.isDuckingActive(), false)

    ctrl.registerPlay('/sfx1.wav', 'sfx', 1)
    assert.equal(ctrl.isDuckingActive(), true)
    assert.equal(Number(ctrl.getTargetVolume('/bgm.mp3')?.toFixed(3)), 0.2)

    // Second overlapping SFX keeps BGM ducked until both stop.
    ctrl.registerPlay('/sfx2.wav', 'sfx', 1)
    ctrl.registerStop('/sfx1.wav')
    assert.equal(ctrl.isDuckingActive(), true)

    ctrl.registerStop('/sfx2.wav')
    assert.equal(ctrl.isDuckingActive(), false)
    assert.equal(Number(ctrl.getTargetVolume('/bgm.mp3')?.toFixed(3)), 0.8)

    ctrl.applyImmediate()
    ctrl.clear()
  })
})
