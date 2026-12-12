import test from 'node:test'
import assert from 'node:assert/strict'
import { WebSqlEngine } from './webSqlStore'

test('WebSqlEngine handles app-config settings upsert and recents trim', () => {
  const engine = new WebSqlEngine({ persist: false })
  const url = engine.load('sqlite:/web/app-config.db')

  engine.execute(url, 'PRAGMA journal_mode=WAL')
  engine.execute(
    url,
    `CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    )`,
  )
  engine.execute(
    url,
    `CREATE TABLE IF NOT EXISTS recent_projects (
      db_path TEXT PRIMARY KEY,
      name TEXT,
      last_opened INTEGER
    )`,
  )

  engine.execute(
    url,
    'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = $2',
    ['locale', 'en'],
  )
  engine.execute(
    url,
    'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT(key) DO UPDATE SET value = $2',
    ['locale', 'de'],
  )

  const settings = engine.select<{ key: string; value: string }[]>(url, 'SELECT key, value FROM settings')
  assert.deepEqual(settings, [{ key: 'locale', value: 'de' }])

  engine.execute(
    url,
    `INSERT INTO recent_projects (db_path, name, last_opened) VALUES ($1, $2, $3)
     ON CONFLICT(db_path) DO UPDATE SET name = $2, last_opened = $3`,
    ['/p/a.sninja', 'A', 100],
  )
  engine.execute(
    url,
    `INSERT INTO recent_projects (db_path, name, last_opened) VALUES ($1, $2, $3)
     ON CONFLICT(db_path) DO UPDATE SET name = $2, last_opened = $3`,
    ['/p/b.sninja', 'B', 300],
  )
  engine.execute(
    url,
    `INSERT INTO recent_projects (db_path, name, last_opened) VALUES ($1, $2, $3)
     ON CONFLICT(db_path) DO UPDATE SET name = $2, last_opened = $3`,
    ['/p/c.sninja', 'C', 200],
  )

  engine.execute(
    url,
    `DELETE FROM recent_projects WHERE db_path NOT IN (
       SELECT db_path FROM recent_projects ORDER BY last_opened DESC LIMIT $1
     )`,
    [2],
  )

  const recents = engine.select<{ db_path: string; name: string; last_opened: number }[]>(
    url,
    'SELECT db_path, name, last_opened FROM recent_projects ORDER BY last_opened DESC LIMIT $1',
    [10],
  )
  assert.deepEqual(
    recents.map((r) => r.name),
    ['B', 'C'],
  )
})

test('WebSqlEngine handles project schema, ALTER TABLE, PRAGMA table_info, batch INSERT, UPDATE, and NOT IN GC', () => {
  const engine = new WebSqlEngine({ persist: false })
  const url = engine.load('sqlite:/web/projects/Default/project.sninja')

  engine.execute(
    url,
    `CREATE TABLE IF NOT EXISTS sounds (
      path TEXT PRIMARY KEY,
      name TEXT,
      volume REAL,
      color TEXT,
      global_index INTEGER,
      active INTEGER,
      sound_id TEXT
    )`,
  )
  engine.execute(url, 'ALTER TABLE sounds ADD COLUMN looping INTEGER')

  const cols = engine.select<{ name: string }[]>(url, 'PRAGMA table_info(sounds)')
  assert.equal(cols.some((c) => c.name === 'looping'), true)

  engine.execute(
    url,
    'INSERT INTO sounds (path, sound_id, name, volume, color, global_index, active, looping) VALUES ($1, $2, $3, $4, $5, $6, $7, $8), ($9, $10, $11, $12, $13, $14, $15, $16)',
    ['/s/1.wav', 'id1', 'One', 1, null, 1, 0, 0, '/s/2.wav', 'id2', 'Two', 0.8, '#ff0000', 0, 0, 1],
  )

  engine.execute(url, 'UPDATE sounds SET sound_id = $1 WHERE path = $2', ['id1_new', '/s/1.wav'])

  const rows = engine.select<{ path: string; sound_id: string; name: string; looping: number }[]>(
    url,
    'SELECT path, sound_id AS sound_id, name, NULL AS gif_id, looping AS looping FROM sounds ORDER BY global_index ASC',
  )
  assert.equal(rows.length, 2)
  assert.equal(rows[0]!.name, 'Two')
  assert.equal(rows[1]!.sound_id, 'id1_new')

  const count = engine.select<{ c: number }[]>(url, 'SELECT COUNT(*) AS c FROM sounds')
  assert.equal(count[0]!.c, 2)

  engine.execute(
    url,
    `CREATE TABLE IF NOT EXISTS gif_blobs (
      id TEXT PRIMARY KEY,
      mime TEXT NOT NULL,
      data TEXT NOT NULL,
      poster TEXT,
      byte_len INTEGER
    )`,
  )
  engine.execute(
    url,
    'INSERT INTO gif_blobs (id, mime, data, poster, byte_len) VALUES ($1, $2, $3, $4, $5) ON CONFLICT(id) DO NOTHING',
    ['g1', 'image/gif', 'AA==', null, 2],
  )
  engine.execute(
    url,
    'INSERT INTO gif_blobs (id, mime, data, poster, byte_len) VALUES ($1, $2, $3, $4, $5) ON CONFLICT(id) DO NOTHING',
    ['g2', 'image/gif', 'BB==', null, 2],
  )
  engine.execute(url, 'DELETE FROM gif_blobs WHERE id NOT IN ($1)', ['g2'])
  const blobs = engine.select<{ id: string }[]>(url, 'SELECT id FROM gif_blobs')
  assert.deepEqual(blobs, [{ id: 'g2' }])
})

test('WebSqlEngine supports PRAGMA user_version, WHERE IN, and fast bulk INSERT upsert', () => {
  const engine = new WebSqlEngine({ persist: false })
  const url = engine.load('sqlite:/web/projects/Perf/project.sninja')

  assert.deepEqual(engine.select(url, 'PRAGMA user_version'), [{ user_version: 0 }])
  engine.execute(url, 'PRAGMA user_version = 1')
  assert.deepEqual(engine.select(url, 'PRAGMA user_version'), [{ user_version: 1 }])

  engine.execute(url, 'CREATE TABLE IF NOT EXISTS gif_blobs (id TEXT PRIMARY KEY, mime TEXT, data TEXT, poster TEXT, byte_len INTEGER)')
  const placeholders: string[] = []
  const params: unknown[] = []
  let p = 1
  for (let i = 0; i < 200; i++) {
    placeholders.push(`($${p++}, $${p++}, $${p++}, $${p++}, $${p++})`)
    params.push(`g${i}`, 'image/gif', `d${i}`, null, i)
  }
  engine.execute(url, `INSERT INTO gif_blobs (id, mime, data, poster, byte_len) VALUES ${placeholders.join(', ')}`, params)

  // Re-insert overlapping rows to verify O(1) conflict replacement
  engine.execute(
    url,
    'INSERT INTO gif_blobs (id, mime, data, poster, byte_len) VALUES ($1, $2, $3, $4, $5), ($6, $7, $8, $9, $10)',
    ['g5', 'image/webp', 'updated5', null, 99, 'g200', 'image/webp', 'new200', null, 200],
  )

  const count = engine.select<{ c: number }[]>(url, 'SELECT COUNT(*) AS c FROM gif_blobs')
  assert.equal(count[0]!.c, 201)

  const matched = engine.select<{ id: string; mime: string; data: string }[]>(
    url,
    'SELECT id, mime, data FROM gif_blobs WHERE id IN ($1, $2, $3)',
    ['g5', 'g199', 'g200'],
  )
  assert.equal(matched.length, 3)
  assert.equal(matched.find((r) => r.id === 'g5')?.data, 'updated5')
  assert.equal(matched.find((r) => r.id === 'g200')?.data, 'new200')
})

