// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { withTimeout } from './withTimeout'

describe('withTimeout', () => {
  it('passes on what the promise settles to in time', async () => {
    await expect(withTimeout(Promise.resolve(1), 1000, 'late')).resolves.toBe(1)
    await expect(
      withTimeout(Promise.reject(new Error('no')), 1000, 'late'),
    ).rejects.toThrow('no')
  })

  it('rejects with a TimeoutError once the time is up', async () => {
    await expect(
      withTimeout(new Promise(() => {}), 1, 'late'),
    ).rejects.toMatchObject({ name: 'TimeoutError', message: 'late' })
  })
})
