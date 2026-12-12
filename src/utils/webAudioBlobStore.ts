/**
 * Browser IndexedDB persistence for uploaded audio files and split-screen documents.
 * Keeps binary blobs across page reloads in web mode without bloating localStorage.
 */

const DB_NAME = 'soundninja-web-media'
const DB_VERSION = 1
const AUDIO_STORE = 'audio_blobs'
const DOC_STORE = 'doc_blobs'

export interface StoredAudioBlob {
  path: string
  blob: Blob
  name: string
  mime: string
  size: number
  mtime: number
  durationSecs?: number
}

export interface StoredDocBlob {
  id: string
  name: string
  mime: string
  kind: 'pdf' | 'script' | 'markdown' | 'image' | 'docx'
  blob?: Blob
  text?: string
  updatedAt: number
}

let dbPromise: Promise<IDBDatabase | null> | null = null

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(AUDIO_STORE)) {
          db.createObjectStore(AUDIO_STORE, { keyPath: 'path' })
        }
        if (!db.objectStoreNames.contains(DOC_STORE)) {
          db.createObjectStore(DOC_STORE, { keyPath: 'id' })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  return openMediaDb().then((db) => {
    if (!db) return null
    return new Promise<T | null>((resolve) => {
      try {
        const tx = db.transaction(storeName, mode)
        const store = tx.objectStore(storeName)
        const req = fn(store)
        req.onsuccess = () => resolve(req.result ?? null)
        req.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
  })
}

export async function putAudioBlob(entry: StoredAudioBlob): Promise<void> {
  await runTx(AUDIO_STORE, 'readwrite', (store) => store.put(entry))
}

export async function getAudioBlob(path: string): Promise<StoredAudioBlob | null> {
  return runTx<StoredAudioBlob>(AUDIO_STORE, 'readonly', (store) => store.get(path))
}

export async function getAllAudioBlobs(): Promise<StoredAudioBlob[]> {
  const res = await runTx<StoredAudioBlob[]>(AUDIO_STORE, 'readonly', (store) => store.getAll())
  return Array.isArray(res) ? res : []
}

export async function deleteAudioBlob(path: string): Promise<void> {
  await runTx(AUDIO_STORE, 'readwrite', (store) => store.delete(path))
}

export async function putDocBlob(entry: StoredDocBlob): Promise<void> {
  await runTx(DOC_STORE, 'readwrite', (store) => store.put(entry))
}

export async function getDocBlob(id: string): Promise<StoredDocBlob | null> {
  return runTx<StoredDocBlob>(DOC_STORE, 'readonly', (store) => store.get(id))
}

export async function deleteDocBlob(id: string): Promise<void> {
  await runTx(DOC_STORE, 'readwrite', (store) => store.delete(id))
}
