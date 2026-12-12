import { invoke } from '@tauri-apps/api/core'
import { mapWithConcurrency } from '~/utils/asyncBatch'

export function isUriPath(pathOrUri: string): boolean {
  return /^(content|file):\/\//i.test(String(pathOrUri || '').trim())
}

export function isContentUri(pathOrUri: string): boolean {
  return /^content:\/\//i.test(String(pathOrUri || '').trim())
}

/**
 * Copy an Android `content://` (or `file://`) URI into a local file under
 * `destDir` using Rust's `tauri_plugin_fs::FsExt` ContentResolver bridge.
 * Regular filesystem paths are returned unchanged.
 */
export async function stageUriToLocal(
  uriOrPath: string,
  destDir: string,
  fallbackName?: string,
): Promise<string> {
  if (!isUriPath(uriOrPath)) return uriOrPath
  return await invoke<string>('stage_uri_to_local', {
    uriOrPath,
    destDir,
    fallbackName: fallbackName ?? null,
  })
}

export async function stageUrisToLocal(
  paths: string[],
  destDir: string,
  fallbackName?: string,
): Promise<string[]> {
  const valid = paths.filter(Boolean)
  if (!valid.length) return []
  return mapWithConcurrency(valid, 6, (p) => stageUriToLocal(p, destDir, fallbackName))
}

/**
 * Write a local file's contents to either a regular path or an Android
 * `content://` URI returned by `save()`.
 */
export async function writeLocalFileToUri(
  localPath: string,
  destUriOrPath: string,
): Promise<void> {
  await invoke('write_local_file_to_uri', {
    localPath,
    destUriOrPath,
  })
}

/**
 * Write UTF-8 text to a local path or Android `content://` URI.
 */
export async function writeTextToUriOrPath(
  pathOrUri: string,
  contents: string,
): Promise<void> {
  if (isContentUri(pathOrUri)) {
    await invoke('write_text_to_uri', { uriOrPath: pathOrUri, contents })
  } else {
    await invoke('write_text_file_abs', { path: pathOrUri, contents })
  }
}

/**
 * Read UTF-8 text from a local path or Android `content://` URI.
 */
export async function readTextFromUriOrPath(pathOrUri: string): Promise<string> {
  if (isUriPath(pathOrUri)) {
    return await invoke<string>('read_text_from_uri', { uriOrPath: pathOrUri })
  }
  return await invoke<string>('read_text_file_abs', { path: pathOrUri })
}
