// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { applyAnnotationPatch, diffAnnotationStrings } from './listPatch'
import { arrow, shape, UUID_B, UUID_C } from './testFixtures'

const a = shape()
const b = shape({ uuid: UUID_B, name: 'B', z: '1' })
const c = shape({ uuid: UUID_C, name: 'C', z: '2' })

const roundTrip = (from: string[], to: string[]): void => {
  expect(applyAnnotationPatch(diffAnnotationStrings(from, to), from)).toEqual(
    to,
  )
  expect(applyAnnotationPatch(diffAnnotationStrings(to, from), to)).toEqual(
    from,
  )
}

describe('annotation list patch', () => {
  it('restores each list exactly across every kind of change', () => {
    const moved = shape({ x: '310.0', y: '5' })
    roundTrip([a, b, c], [moved, b, c])
    roundTrip([a, b, c], [a, c])
    roundTrip([a, b], [a, b, c])
    roundTrip([a, b, c], [c, a, b])
    roundTrip([a, b, c], [c, moved])
    roundTrip([], [a])
    roundTrip([a, a, b], [b, a])
    // No uuid, a repeated key, a token with no `=`, an empty token.
    roundTrip(['x=1|y=2', 'x=1|x=2|flag||y=3'], ['x=1|x=2|flag||y=4', 'x=9'])
  })

  it('stores unchanged annotations as indices and a change as its fields', () => {
    const moved = shape({ uuid: UUID_B, name: 'B', z: '1', x: '12.5' })
    const patch = diffAnnotationStrings([a, b, c], [a, moved, c])
    expect(patch.from).toBe(3)
    expect(patch.to[0]).toBe(0)
    expect(patch.to[2]).toBe(2)
    const change = patch.to[1] as { i: number; t: unknown[] }
    expect(change.i).toBe(1)
    expect(change.t.filter((t) => typeof t === 'string')).toEqual(['x=12.5'])
    expect(diffAnnotationStrings([a, b, c], [a, b, c]).to).toEqual([[0, 3]])
  })

  it('never stores a field the change leaves alone', () => {
    const url = `data:image/png;base64,${'A'.repeat(100_000)}`
    const from = [shape({ URL: url }), b]
    const to = [shape({ URL: url, x: '1.0' }), b]
    const size = (value: unknown): number => JSON.stringify(value).length
    expect(size(diffAnnotationStrings(from, to))).toBeLessThan(1_000)
    expect(size(diffAnnotationStrings(to, from))).toBeLessThan(1_000)
  })

  it('keeps a field written since the entry was recorded', () => {
    // A node move rewrites an arrow's targetNode without an undo entry.
    const before = arrow({ targetPoint: undefined, targetNode: '1,1' })
    const after = arrow({ targetPoint: undefined, targetNode: '1,1', z: '7' })
    const now = arrow({ targetPoint: undefined, targetNode: '50,60', z: '7' })
    const restored = applyAnnotationPatch(
      diffAnnotationStrings([a, after], [a, before]),
      [a, now],
    )
    expect(restored[0]).toBe(a)
    expect(restored[1]).toContain('targetNode=50,60')
    expect(restored[1]).not.toContain('z=7')
    expect(restored[1]).toContain(`uuid=${UUID_B}`)
  })

  it('throws on a list of another length, a missing field or a bad shape', () => {
    const patch = diffAnnotationStrings([a, b], [a])
    expect(() => applyAnnotationPatch(patch, [a])).toThrow(/changed since/)
    const change = diffAnnotationStrings([a], [shape({ x: '1.0' })])
    expect(() => applyAnnotationPatch(change, ['uuid=q'])).toThrow(
      /changed since/,
    )
    expect(() => applyAnnotationPatch({ from: 1, to: [4] }, [a])).toThrow(
      /malformed/,
    )
    expect(() => applyAnnotationPatch({ from: 1 } as any, [a])).toThrow(
      /malformed/,
    )
    expect(() =>
      applyAnnotationPatch({ from: 1, to: [null] } as any, [a]),
    ).toThrow(/malformed/)
  })
})
