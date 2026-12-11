// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { readAnnotations } from './parse'
import { arrow, shape, UUID_A, UUID_B } from './testFixtures'
import { nodeAtPoint, nodeTargetOf, retargetNodeArrows } from './arrowNodes'

const read = (strings: string[]) => readAnnotations(strings).annotations

const nodeArrow = arrow({ targetPoint: undefined, targetNode: '10.0,20.0' })

describe('retargetNodeArrows', () => {
  it("rewrites a node arrow's targetNode to its node's centre", () => {
    const list = read([shape(), nodeArrow])
    const next = retargetNodeArrows(
      list,
      (id) => (id === 'n1' ? { x: 100, y: 200.5 } : undefined),
      (uuid) => (uuid === UUID_B ? 'n1' : undefined),
    )
    expect(next[1].fields['targetNode']).toBe('100,200.5')
    // Other fields keep their original text.
    expect(next[1].raw).toContain('x=0.0')
    expect(next[1].raw).toContain('targetNode=100,200.5')
    expect(next[0]).toBe(list[0])
  })

  it('leaves an unresolved arrow and one already at the centre alone', () => {
    const list = read([shape(), nodeArrow])
    expect(
      retargetNodeArrows(
        list,
        () => ({ x: 1, y: 1 }),
        () => undefined,
      ),
    ).toBe(list)
    expect(
      retargetNodeArrows(
        list,
        () => undefined,
        () => 'gone',
      ),
    ).toBe(list)
    expect(
      retargetNodeArrows(
        list,
        () => ({ x: 10, y: 20 }),
        () => 'n1',
      ),
    ).toBe(list)
  })

  it('never touches targetPoint or targetAnnotation arrows', () => {
    const list = read([
      shape(),
      arrow({ targetNode: '1,1' }),
    ])
    expect(nodeTargetOf(list[1])).toBeUndefined()
    expect(
      retargetNodeArrows(
        list,
        () => ({ x: 5, y: 5 }),
        () => 'n1',
      ),
    ).toBe(list)
    const toAnnotation = read([
      shape(),
      arrow({
        targetPoint: undefined,
        targetAnnotation: UUID_A,
        targetNode: '1,1',
      }),
    ])
    expect(nodeTargetOf(toAnnotation[1])).toBeUndefined()
  })
})

describe('nodeAtPoint', () => {
  it('returns the last node whose box holds the point', () => {
    const nodes = [
      { id: 'a', x: 0, y: 0, width: 40, height: 40 },
      { id: 'b', x: 10, y: 10, width: 40, height: 40 },
      { id: 'c', x: 500, y: 500, width: 40, height: 40 },
    ]
    expect(nodeAtPoint(nodes, { x: 5, y: 5 })).toBe('b')
    expect(nodeAtPoint(nodes, { x: -15, y: -15 })).toBe('a')
    expect(nodeAtPoint(nodes, { x: 200, y: 200 })).toBeUndefined()
  })

  it('matches a node of unknown size at its exact centre only', () => {
    const nodes = [{ id: 'a', x: 3.25, y: -7, width: 0, height: 0 }]
    expect(nodeAtPoint(nodes, { x: 3.25, y: -7 })).toBe('a')
    expect(nodeAtPoint(nodes, { x: 3.5, y: -7 })).toBeUndefined()
  })
})
