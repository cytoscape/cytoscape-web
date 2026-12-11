// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  settleAll,
  STYLE_LOCK_PREFIX,
  withStyleWriteLock,
} from './styleWriteLock'

/** A task that waits until released, recording when it starts and ends. */
const gate = (log: string[], name: string) => {
  let release: () => void = () => {}
  const done = new Promise<void>((resolve) => {
    release = resolve
  })
  const task = async (): Promise<void> => {
    log.push(`${name} start`)
    await done
    log.push(`${name} end`)
  }
  return { task, release }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  vi.unstubAllGlobals()
})

// Review on #1083: with Promise.all, one branch failing released the style's
// lock while the other was still writing
describe('settleAll', () => {
  it('rejects only once every branch has settled', async () => {
    const log: string[] = []
    const slow = gate(log, 'slow')
    const failing = Promise.reject(new Error('first failed'))

    const all = settleAll([failing, slow.task()])
    let settled = false
    void all.catch(() => {
      settled = true
    })
    await flush()
    expect(settled).toBe(false)

    slow.release()
    await expect(all).rejects.toThrow('first failed')
    expect(log).toEqual(['slow start', 'slow end'])
  })

  it('resolves when every branch succeeds', async () => {
    await expect(
      settleAll([Promise.resolve(), Promise.resolve()]),
    ).resolves.toBe(undefined)
  })
})

// Review on #1083: an add then a remove of one favorite could interleave
// their writes across the two databases and leave the style in neither.
describe('withStyleWriteLock', () => {
  describe('without Web Locks', () => {
    it('runs the writes of one style one after another, in order', async () => {
      vi.stubGlobal('navigator', {})
      const log: string[] = []
      const first = gate(log, 'first')
      const second = gate(log, 'second')

      const a = withStyleWriteLock('s1', first.task)
      const b = withStyleWriteLock('s1', second.task)
      await flush()
      expect(log).toEqual(['first start'])

      first.release()
      await flush()
      expect(log).toEqual(['first start', 'first end', 'second start'])
      second.release()
      await Promise.all([a, b])
      expect(log).toEqual([
        'first start',
        'first end',
        'second start',
        'second end',
      ])
    })

    it('runs writes of different styles side by side', async () => {
      vi.stubGlobal('navigator', {})
      const log: string[] = []
      const one = gate(log, 'one')
      const two = gate(log, 'two')

      const a = withStyleWriteLock('s1', one.task)
      const b = withStyleWriteLock('s2', two.task)
      await flush()
      expect(log).toEqual(['one start', 'two start'])
      one.release()
      two.release()
      await Promise.all([a, b])
    })

    it('keeps going after a write fails, and reports the failure', async () => {
      vi.stubGlobal('navigator', {})
      const failing = withStyleWriteLock('s1', async () => {
        throw new Error('write failed')
      })
      const next = withStyleWriteLock('s1', async () => 'ok')

      await expect(failing).rejects.toThrow('write failed')
      await expect(next).resolves.toBe('ok')
    })
  })

  // Web Locks orders the writes of every tab of the origin, not only this one
  it('holds a Web Lock named after the style, when the browser has them', async () => {
    const request = vi.fn(
      async (_name: string, callback: () => Promise<unknown>) => callback(),
    )
    vi.stubGlobal('navigator', { locks: { request } })

    await expect(withStyleWriteLock('s1', async () => 'done')).resolves.toBe(
      'done',
    )
    expect(request).toHaveBeenCalledWith(
      `${STYLE_LOCK_PREFIX}s1`,
      expect.any(Function),
    )
  })
})
