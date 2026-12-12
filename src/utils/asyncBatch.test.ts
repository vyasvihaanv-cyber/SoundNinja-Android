import test from 'node:test'
import assert from 'node:assert/strict'
import { mapWithConcurrency } from './asyncBatch.ts'

test('mapWithConcurrency preserves input order and enforces max concurrency', async () => {
  const delays = [30, 5, 25, 1, 15, 10, 2, 20]
  let inFlight = 0
  let maxInFlight = 0

  const result = await mapWithConcurrency(delays, 3, async (ms, idx) => {
    inFlight++
    maxInFlight = Math.max(maxInFlight, inFlight)
    await new Promise((r) => setTimeout(r, ms))
    inFlight--
    return `${idx}:${ms}`
  })

  assert.equal(maxInFlight, 3)
  assert.deepEqual(
    result,
    delays.map((ms, idx) => `${idx}:${ms}`),
  )
})

test('mapWithConcurrency handles empty input and concurrency larger than items', async () => {
  assert.deepEqual(await mapWithConcurrency([], 4, async (x) => x), [])
  const out = await mapWithConcurrency([10, 20], 10, async (n) => n * 2)
  assert.deepEqual(out, [20, 40])
})
