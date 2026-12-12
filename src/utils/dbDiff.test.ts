import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { computeConfigDiff } from './dbDiff.ts'
import { WebSqlEngine } from './webSqlStore.ts'
import type { ProjectConfig } from './db.ts'

function baseConfig(): ProjectConfig {
  return {
    settings: {
      theme: 'soundninja',
      customCss: '',
      outputSource: 'default',
      stopOnRetrigger: true,
      overlapSounds: false,
      duckingEnabled: false,
      duckLevel: 0.25,
    },
    tabList: [{ name: 'FX' }, { name: 'BGM' }],
    files: [
      {
        id: 'a1',
        name: 'Airhorn',
        path: '/sounds/airhorn.wav',
        volume: 1,
        tabs: ['All', 'FX'],
        active: false,
        index: 0,
        tabIndexes: { FX: 0 },
        tagIds: [],
      },
      {
        id: 'b2',
        name: 'Theme',
        path: '/sounds/theme.wav',
        volume: 0.8,
        tabs: ['All', 'BGM'],
        active: false,
        index: 1,
        tabIndexes: { BGM: 0 },
        tagIds: ['t1'],
        channel: 'bgm',
      },
    ],
    separators: [],
    tags: [{ id: 't1', name: 'Music', color: '#00d4ff' }],
  }
}

const normTab = (v: unknown) => String(v || 'slide')
const normSort = (v: unknown) => String(v || 'user')

describe('computeConfigDiff', () => {
  it('requests fullSync when no previous baseline exists', () => {
    const diff = computeConfigDiff(null, baseConfig(), normTab, normSort)
    assert.equal(diff.fullSync, true)
    assert.equal(diff.hasChanges, true)
  })

  it('produces zero operations when config is unchanged', () => {
    const prev = baseConfig()
    const next = structuredClone(prev)
    const diff = computeConfigDiff(prev, next, normTab, normSort)
    assert.equal(diff.fullSync, false)
    assert.equal(diff.hasChanges, false)
    assert.equal(diff.soundsUpsert.length, 0)
    assert.equal(diff.settingsUpsert.length, 0)
  })

  it('diffs only the single modified sound and setting without touching untouched rows', () => {
    const prev = baseConfig()
    const next = structuredClone(prev)
    next.files[0]!.fxPreset = 'radio'
    next.files[0]!.playbackRate = 1.25
    next.settings.duckingEnabled = true

    const diff = computeConfigDiff(prev, next, normTab, normSort)
    assert.equal(diff.fullSync, false)
    assert.equal(diff.hasChanges, true)
    assert.deepEqual(diff.settingsUpsert, [['duckingEnabled', 'true']])
    assert.deepEqual(
      diff.soundsUpsert.map((f) => f.path),
      ['/sounds/airhorn.wav'],
    )
    assert.equal(diff.soundsDeletePaths.length, 0)
    assert.equal(diff.tabsChanged, false)
  })

  it('tracks removed sounds and deletes them cleanly via WebSqlEngine WHERE IN', () => {
    const prev = baseConfig()
    const next = structuredClone(prev)
    next.files.splice(1, 1)

    const diff = computeConfigDiff(prev, next, normTab, normSort)
    assert.deepEqual(diff.soundsDeletePaths, ['/sounds/theme.wav'])
    assert.deepEqual(diff.soundTabsDeletePaths, ['/sounds/theme.wav'])
    assert.deepEqual(diff.soundTagsDeletePaths, ['/sounds/theme.wav'])

    const engine = new WebSqlEngine({ persist: false })
    engine.load('sqlite:test-diff')
    engine.execute('sqlite:test-diff', 'CREATE TABLE sounds (path TEXT PRIMARY KEY, name TEXT)')
    engine.execute('sqlite:test-diff', 'INSERT INTO sounds (path, name) VALUES ($1, $2), ($3, $4)', [
      '/sounds/airhorn.wav',
      'Airhorn',
      '/sounds/theme.wav',
      'Theme',
    ])
    const [removed] = engine.execute('sqlite:test-diff', 'DELETE FROM sounds WHERE path IN ($1)', [
      '/sounds/theme.wav',
    ])
    assert.equal(removed, 1)
    const remaining = engine.select<{ path: string }[]>('sqlite:test-diff', 'SELECT path FROM sounds')
    assert.deepEqual(remaining, [{ path: '/sounds/airhorn.wav' }])
  })
})
