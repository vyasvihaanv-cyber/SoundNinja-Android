/**
 * Lightweight in-memory + localStorage-backed SQLite subset store used by the
 * browser Tauri shim (`plugin:sql|*`). Supports all DDL/DML/DQL statements
 * executed by `src/utils/appConfig.ts` and `src/utils/db.ts`.
 */

export interface SqlTable {
  columns: string[]
  primaryKey: string | null
  rows: Record<string, unknown>[]
}

export interface SqlDatabase {
  tables: Record<string, SqlTable>
  userVersion?: number
}

const STORAGE_PREFIX = 'sn:web-sql:'

function normalizeDbKey(dbUrl: string): string {
  return String(dbUrl || 'default').replace(/\\/g, '/').toLowerCase()
}

function splitTopLevelCsv(input: string): string[] {
  const parts: string[] = []
  let depth = 0
  let inQuote: string | null = null
  let cur = ''
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!
    if (inQuote) {
      cur += ch
      if (ch === inQuote && input[i - 1] !== '\\') inQuote = null
      continue
    }
    if (ch === "'" || ch === '"') {
      inQuote = ch
      cur += ch
      continue
    }
    if (ch === '(') {
      depth++
      cur += ch
      continue
    }
    if (ch === ')') {
      depth--
      cur += ch
      continue
    }
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  if (cur.trim()) parts.push(cur.trim())
  return parts
}

function resolveTokenValue(token: string, values: unknown[]): unknown {
  const t = token.trim()
  const paramMatch = /^\$(\d+)$/.exec(t)
  if (paramMatch) {
    const idx = Number(paramMatch[1]) - 1
    return idx >= 0 && idx < values.length ? values[idx] : null
  }
  if (/^null$/i.test(t)) return null
  if (/^'(.*)'$/s.test(t)) return t.slice(1, -1).replace(/''/g, "'")
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t)
  return t
}

function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0
  if (a == null) return -1
  if (b == null) return 1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b))
}

export class WebSqlEngine {
  private dbs = new Map<string, SqlDatabase>()
  private persist: boolean
  private dirtyKeys = new Set<string>()
  private flushScheduled = false

  constructor(options?: { persist?: boolean }) {
    this.persist = options?.persist ?? (typeof localStorage !== 'undefined')
    if (this.persist && typeof window !== 'undefined') {
      const onUnload = () => this.flush()
      window.addEventListener('pagehide', onUnload)
      window.addEventListener('beforeunload', onUnload)
    }
  }

  load(dbUrl: string): string {
    const key = normalizeDbKey(dbUrl)
    if (!this.dbs.has(key)) {
      const restored = this.readFromStorage(key)
      this.dbs.set(key, restored ?? { tables: {}, userVersion: 0 })
    }
    return dbUrl
  }

  close(_dbUrl?: string): boolean {
    this.flush()
    return true
  }

  hasDatabase(dbUrl: string): boolean {
    const key = normalizeDbKey(dbUrl)
    if (this.dbs.has(key)) return true
    if (this.persist && typeof localStorage !== 'undefined') {
      try {
        return localStorage.getItem(STORAGE_PREFIX + key) !== null
      } catch {
        return false
      }
    }
    return false
  }

  copyDatabase(srcUrl: string, dstUrl: string): boolean {
    const srcKey = normalizeDbKey(srcUrl)
    const dstKey = normalizeDbKey(dstUrl)
    const src = this.dbs.get(srcKey) ?? this.readFromStorage(srcKey)
    if (!src) return false
    const cloned: SqlDatabase = JSON.parse(JSON.stringify(src))
    this.dbs.set(dstKey, cloned)
    this.scheduleWrite(dstKey)
    return true
  }

  deleteDatabase(dbUrl: string): void {
    const key = normalizeDbKey(dbUrl)
    this.dbs.delete(key)
    this.dirtyKeys.delete(key)
    if (this.persist && typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(STORAGE_PREFIX + key)
      } catch {
        /* ignore */
      }
    }
  }

  /** Flush any pending coalesced writes to localStorage immediately. */
  flush(): void {
    this.flushScheduled = false
    if (!this.persist || typeof localStorage === 'undefined' || !this.dirtyKeys.size) return
    const keys = [...this.dirtyKeys]
    this.dirtyKeys.clear()
    for (const key of keys) {
      const db = this.dbs.get(key)
      if (!db) continue
      try {
        localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(db))
      } catch {
        /* storage quota exceeded or private browsing */
      }
    }
  }

  private getDb(dbUrl: string): SqlDatabase {
    const key = normalizeDbKey(dbUrl)
    let db = this.dbs.get(key)
    if (!db) {
      db = this.readFromStorage(key) ?? { tables: {}, userVersion: 0 }
      this.dbs.set(key, db)
    }
    return db
  }

  private readFromStorage(key: string): SqlDatabase | null {
    if (!this.persist || typeof localStorage === 'undefined') return null
    try {
      const raw = localStorage.getItem(STORAGE_PREFIX + key)
      if (!raw) return null
      const parsed = JSON.parse(raw) as SqlDatabase
      if (parsed && typeof parsed === 'object' && parsed.tables) return parsed
      return null
    } catch {
      return null
    }
  }

  private scheduleWrite(key: string): void {
    if (!this.persist || typeof localStorage === 'undefined') return
    this.dirtyKeys.add(key)
    if (this.flushScheduled) return
    this.flushScheduled = true
    queueMicrotask(() => this.flush())
  }

  private writeToStorage(key: string, _db: SqlDatabase): void {
    this.scheduleWrite(key)
  }

  execute(dbUrl: string, rawQuery: string, values: unknown[] = []): [number, number] {
    const db = this.getDb(dbUrl)
    const key = normalizeDbKey(dbUrl)
    const q = rawQuery.replace(/\s+/g, ' ').trim()

    if (/^PRAGMA\b/i.test(q)) {
      const verSet = /^PRAGMA\s+user_version\s*=\s*(\d+)$/i.exec(q)
      if (verSet) {
        db.userVersion = Number(verSet[1]) || 0
        this.writeToStorage(key, db)
      }
      return [0, 0]
    }

    // CREATE TABLE [IF NOT EXISTS] name (col definitions...)
    const createMatch = /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*\((.+)\)$/i.exec(q)
    if (createMatch) {
      const tableName = createMatch[1]!
      if (!db.tables[tableName]) {
        const defs = splitTopLevelCsv(createMatch[2]!)
        const columns: string[] = []
        let primaryKey: string | null = null
        for (const def of defs) {
          const tokens = def.trim().split(/\s+/)
          const col = tokens[0]
          if (!col || /^PRIMARY|FOREIGN|UNIQUE|CHECK$/i.test(col)) continue
          columns.push(col)
          if (/\bPRIMARY\s+KEY\b/i.test(def)) primaryKey = col
        }
        db.tables[tableName] = { columns, primaryKey, rows: [] }
        this.writeToStorage(key, db)
      }
      return [0, 0]
    }

    // ALTER TABLE name ADD COLUMN col type
    const alterMatch = /^ALTER\s+TABLE\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+ADD\s+COLUMN\s+([a-zA-Z_][a-zA-Z0-9_]*)\b/i.exec(q)
    if (alterMatch) {
      const table = db.tables[alterMatch[1]!]
      const col = alterMatch[2]!
      if (table && !table.columns.includes(col)) {
        table.columns.push(col)
        for (const row of table.rows) {
          if (!(col in row)) row[col] = null
        }
        this.writeToStorage(key, db)
      }
      return [0, 0]
    }

    // DELETE FROM table [WHERE ...]
    const deleteMatch = /^DELETE\s+FROM\s+([a-zA-Z_][a-zA-Z0-9_]*)(?:\s+WHERE\s+(.+))?$/i.exec(q)
    if (deleteMatch) {
      const table = db.tables[deleteMatch[1]!]
      if (!table) return [0, 0]
      const where = deleteMatch[2]?.trim()
      const before = table.rows.length
      if (!where) {
        table.rows = []
      } else {
        // WHERE col = $1
        const eqMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(\$\d+|'[^']*'|-?\d+)$/i.exec(where)
        if (eqMatch) {
          const col = eqMatch[1]!
          const target = resolveTokenValue(eqMatch[2]!, values)
          table.rows = table.rows.filter((r) => r[col] !== target)
        } else {
          // WHERE col NOT IN (SELECT col FROM table ORDER BY orderCol DESC LIMIT $1)
          const subMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\s+NOT\s+IN\s*\(\s*SELECT\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+FROM\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+ORDER\s+BY\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+(ASC|DESC)\s+LIMIT\s+(\$\d+|\d+)\s*\)$/i.exec(where)
          if (subMatch) {
            const col = subMatch[1]!
            const subCol = subMatch[2]!
            const subTable = db.tables[subMatch[3]!]
            const orderCol = subMatch[4]!
            const dir = subMatch[5]!.toUpperCase() === 'DESC' ? -1 : 1
            const limit = Number(resolveTokenValue(subMatch[6]!, values)) || 0
            const keep = new Set(
              (subTable?.rows ?? [])
                .slice()
                .sort((a, b) => compareValues(a[orderCol], b[orderCol]) * dir)
                .slice(0, Math.max(0, limit))
                .map((r) => r[subCol]),
            )
            table.rows = table.rows.filter((r) => keep.has(r[col]))
          } else {
            // WHERE col NOT IN ($1, $2, ...)
            const notInMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\s+NOT\s+IN\s*\(([^)]+)\)$/i.exec(where)
            if (notInMatch) {
              const col = notInMatch[1]!
              const keep = new Set(
                splitTopLevelCsv(notInMatch[2]!).map((tok) => resolveTokenValue(tok, values)),
              )
              table.rows = table.rows.filter((r) => keep.has(r[col]))
            } else {
              // WHERE col IN ($1, $2, ...)
              const inMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\s+IN\s*\(([^)]+)\)$/i.exec(where)
              if (inMatch) {
                const col = inMatch[1]!
                const drop = new Set(
                  splitTopLevelCsv(inMatch[2]!).map((tok) => resolveTokenValue(tok, values)),
                )
                table.rows = table.rows.filter((r) => !drop.has(r[col]))
              }
            }
          }
        }
      }
      const removed = before - table.rows.length
      this.writeToStorage(key, db)
      return [removed, 0]
    }

    // UPDATE table SET col = $1 [, ...] WHERE whereCol = $2
    const updateMatch = /^UPDATE\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+SET\s+(.+?)\s+WHERE\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(\$\d+|'[^']*'|-?\d+)$/i.exec(q)
    if (updateMatch) {
      const table = db.tables[updateMatch[1]!]
      if (!table) return [0, 0]
      const assignments = splitTopLevelCsv(updateMatch[2]!).map((pair) => {
        const [lhs, rhs] = pair.split('=').map((s) => s.trim())
        return { col: lhs!, val: resolveTokenValue(rhs!, values) }
      })
      const whereCol = updateMatch[3]!
      const whereVal = resolveTokenValue(updateMatch[4]!, values)
      let affected = 0
      for (const row of table.rows) {
        if (row[whereCol] === whereVal) {
          for (const a of assignments) row[a.col] = a.val
          affected++
        }
      }
      this.writeToStorage(key, db)
      return [affected, 0]
    }

    // INSERT INTO table (cols...) VALUES (...), (...) [ON CONFLICT(col) DO NOTHING | DO UPDATE SET ...]
    const insertMatch = /^INSERT\s+INTO\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]+)\)\s*VALUES\s*(.+?)(?:\s+ON\s+CONFLICT\s*\(([^)]+)\)\s+DO\s+(NOTHING|UPDATE\s+SET\s+.+))?$/i.exec(q)
    if (insertMatch) {
      const tableName = insertMatch[1]!
      const table = db.tables[tableName]
      if (!table) return [0, 0]
      const cols = splitTopLevelCsv(insertMatch[2]!)
      const tuplesRaw = insertMatch[3]!.trim()
      const conflictCol = insertMatch[4]?.trim() || table.primaryKey
      const conflictAction = insertMatch[5]?.trim() || ''

      // Split tuples like "($1, $2), ($3, $4)"
      const tuples: string[] = []
      let depth = 0
      let start = -1
      let inQuote: string | null = null
      for (let i = 0; i < tuplesRaw.length; i++) {
        const ch = tuplesRaw[i]!
        if (inQuote) {
          if (ch === inQuote && tuplesRaw[i - 1] !== '\\') inQuote = null
          continue
        }
        if (ch === "'" || ch === '"') {
          inQuote = ch
          continue
        }
        if (ch === '(') {
          if (depth === 0) start = i + 1
          depth++
        } else if (ch === ')') {
          depth--
          if (depth === 0 && start >= 0) {
            tuples.push(tuplesRaw.slice(start, i))
            start = -1
          }
        }
      }

      let affected = 0
      const conflictIndex = conflictCol && tuples.length > 1
        ? new Map<unknown, number>(table.rows.map((r, idx) => [r[conflictCol], idx]))
        : null

      for (const tuple of tuples) {
        const rawVals = splitTopLevelCsv(tuple)
        const record: Record<string, unknown> = {}
        for (const c of table.columns) record[c] = null
        cols.forEach((col, i) => {
          record[col] = i < rawVals.length ? resolveTokenValue(rawVals[i]!, values) : null
        })

        let existingIdx = -1
        if (conflictCol) {
          if (conflictIndex) {
            const found = conflictIndex.get(record[conflictCol])
            existingIdx = found !== undefined ? found : -1
          } else {
            existingIdx = table.rows.findIndex((r) => r[conflictCol] === record[conflictCol])
          }
        }

        if (existingIdx >= 0) {
          if (/^NOTHING$/i.test(conflictAction)) {
            continue
          }
          const updateSetMatch = /^UPDATE\s+SET\s+(.+)$/i.exec(conflictAction)
          if (updateSetMatch) {
            const target = table.rows[existingIdx]!
            const pairs = splitTopLevelCsv(updateSetMatch[1]!)
            for (const pair of pairs) {
              const [lhs, rhs] = pair.split('=').map((s) => s.trim())
              if (lhs && rhs) target[lhs] = resolveTokenValue(rhs, values)
            }
            affected++
          } else {
            table.rows[existingIdx] = record
            affected++
          }
        } else {
          const newIdx = table.rows.length
          table.rows.push(record)
          if (conflictIndex && conflictCol) {
            conflictIndex.set(record[conflictCol], newIdx)
          }
          affected++
        }
      }
      this.writeToStorage(key, db)
      return [affected, table.rows.length]
    }

    return [0, 0]
  }

  select<T = Record<string, unknown>[]>(dbUrl: string, rawQuery: string, values: unknown[] = []): T {
    const db = this.getDb(dbUrl)
    const q = rawQuery.replace(/\s+/g, ' ').trim()

    // PRAGMA user_version
    if (/^PRAGMA\s+user_version$/i.test(q)) {
      return [{ user_version: db.userVersion ?? 0 }] as unknown as T
    }

    // PRAGMA table_info(table)
    const pragmaMatch = /^PRAGMA\s+table_info\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\)$/i.exec(q)
    if (pragmaMatch) {
      const table = db.tables[pragmaMatch[1]!]
      return (table ? table.columns.map((name) => ({ name })) : []) as unknown as T
    }

    // SELECT COUNT(*) AS alias FROM table
    const countMatch = /^SELECT\s+COUNT\(\*\)(?:\s+AS\s+([a-zA-Z_][a-zA-Z0-9_]*))?\s+FROM\s+([a-zA-Z_][a-zA-Z0-9_]*)$/i.exec(q)
    if (countMatch) {
      const alias = countMatch[1] || 'c'
      const table = db.tables[countMatch[2]!]
      return [{ [alias]: table?.rows.length ?? 0 }] as unknown as T
    }

    // SELECT cols FROM table [WHERE col = $1 | col IN (...)] [ORDER BY col ASC|DESC] [LIMIT $1]
    const selectMatch = /^SELECT\s+(.+?)\s+FROM\s+([a-zA-Z_][a-zA-Z0-9_]*)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER\s+BY\s+([a-zA-Z_][a-zA-Z0-9_]*)(?:\s+(ASC|DESC))?)?(?:\s+LIMIT\s+(\$\d+|\d+))?$/i.exec(q)
    if (!selectMatch) return [] as unknown as T

    const colsRaw = selectMatch[1]!.trim()
    const table = db.tables[selectMatch[2]!]
    if (!table) return [] as unknown as T

    let rows = table.rows.slice()

    const where = selectMatch[3]?.trim()
    if (where) {
      const eqMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(\$\d+|'[^']*'|-?\d+)$/i.exec(where)
      if (eqMatch) {
        const col = eqMatch[1]!
        const target = resolveTokenValue(eqMatch[2]!, values)
        rows = rows.filter((r) => r[col] === target)
      } else {
        const inMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\s+IN\s*\(([^)]+)\)$/i.exec(where)
        if (inMatch) {
          const col = inMatch[1]!
          const targets = new Set(
            splitTopLevelCsv(inMatch[2]!).map((tok) => resolveTokenValue(tok, values)),
          )
          rows = rows.filter((r) => targets.has(r[col]))
        }
      }
    }

    const orderCol = selectMatch[4]
    const orderDir = (selectMatch[5] || 'ASC').toUpperCase() === 'DESC' ? -1 : 1
    if (orderCol) {
      rows.sort((a, b) => compareValues(a[orderCol], b[orderCol]) * orderDir)
    }

    const limitToken = selectMatch[6]
    if (limitToken) {
      const limit = Number(resolveTokenValue(limitToken, values))
      if (Number.isFinite(limit) && limit >= 0) rows = rows.slice(0, limit)
    }

    if (colsRaw === '*') {
      return rows.map((r) => ({ ...r })) as unknown as T
    }

    const projections = splitTopLevelCsv(colsRaw).map((expr) => {
      const aliasMatch = /^(.+?)\s+AS\s+([a-zA-Z_][a-zA-Z0-9_]*)$/i.exec(expr)
      if (aliasMatch) {
        return { source: aliasMatch[1]!.trim(), alias: aliasMatch[2]!.trim() }
      }
      return { source: expr.trim(), alias: expr.trim() }
    })

    return rows.map((r) => {
      const out: Record<string, unknown> = {}
      for (const p of projections) {
        if (/^NULL$/i.test(p.source)) {
          out[p.alias] = null
        } else {
          out[p.alias] = p.source in r ? r[p.source] : null
        }
      }
      return out
    }) as unknown as T
  }
}
