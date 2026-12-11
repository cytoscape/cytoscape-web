// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

// Ticket ids from the private work queue and the private audit's name mean
// nothing to a reader of this repository. Comments and docs name the
// behaviour instead. The patterns are assembled from parts so this file does
// not match itself. POSIX classes stand in for \b, which git's ERE does not
// support on every platform.
const NOT_WORD = '[^[:alnum:]_]'
const PRIVATE_IDS = [
  `(^|${NOT_WORD})Q` + `-[0-9]+(${NOT_WORD}|$)`,
  'cw5' + '-audit',
]

const trackedMatches = (): string[] => {
  const args = ['grep', '-nI', '-E', '-e', PRIVATE_IDS.join('|')]
  try {
    const out = execFileSync('git', args, {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    })
    return out.split('\n').filter((line) => line !== '')
  } catch (error: any) {
    // git grep exits 1 when nothing matches.
    if (error?.status === 1) return []
    throw error
  }
}

describe('tracked files', () => {
  it('name no private tracker ids', () => {
    expect(trackedMatches()).toEqual([])
  }, 30_000)
})
