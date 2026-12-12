/**
 * Runs an async worker over `items` with a bounded concurrency limit while
 * preserving input order. Avoids both sequential waterfalls and unbounded IPC
 * fan-out on large imports.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (!items.length) return []
  const limit = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length))
  const results = new Array<R>(items.length)
  let next = 0

  async function runWorker(): Promise<void> {
    while (true) {
      const idx = next++
      if (idx >= items.length) return
      results[idx] = await worker(items[idx]!, idx)
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()))
  return results
}
