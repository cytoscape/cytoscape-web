// @vitest-environment node
/**
 * Copies for a paste: fresh uuids, references remapped to the copies, and an
 * order `addAnnotations` accepts.
 */
import { describe, expect, it } from 'vitest'

import type { Annotation } from '../Annotation'
import { nodeAtPoint, nodeTargetOf } from './arrowNodes'
import { cloneAnnotations } from './clone'
import { addAnnotations, getAnnotation } from './crud'
import { readAnnotations } from './parse'
import {
  arrow,
  CLASS,
  pipe,
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from './testFixtures'

const UUID_D = '3f6a1d2e-8b4c-4e1f-9a2b-7c8d9e0f1a2b'

const read = (strings: string[]): readonly Annotation[] =>
  readAnnotations(strings).annotations

const group = (members: string, fields: Record<string, string> = {}) =>
  pipe({
    type: `${CLASS}.GroupAnnotation`,
    uuid: UUID_C,
    canvas: 'foreground',
    name: 'Group 1',
    x: '0.0',
    y: '0.0',
    z: '2',
    memberUUIDs: members,
    ...fields,
  })

const NO_OFFSET = { x: 0, y: 0 }

/** Adds the copies to `destination`, failing the test when rejected. */
const paste = (
  copied: readonly Annotation[],
  destination: readonly Annotation[] = [],
  offset = NO_OFFSET,
) => {
  const cloned = cloneAnnotations(copied, offset, destination)
  const result = addAnnotations(destination, cloned.inputs)
  expect(result.diagnostics).toEqual([])
  expect(result.ok).toBe(true)
  return { ...cloned, annotations: result.annotations }
}

describe('cloneAnnotations', () => {
  it('gives fresh uuids and points a copied arrow at the copied shape', () => {
    // Arrow first in the list: the copies must still add the shape first.
    const list = read([
      arrow({ targetAnnotation: UUID_D, targetPoint: undefined }),
      shape(),
      shape({ uuid: UUID_D, name: 'D', z: '2' }),
    ])
    const { annotations, uuids } = paste(list, list)

    expect(annotations).toHaveLength(6)
    const arrowCopy = getAnnotation(annotations, uuids.get(UUID_B)!)!
    expect(arrowCopy.uuid).not.toBe(UUID_B)
    expect(arrowCopy.fields['sourceAnnotation']).toBe(uuids.get(UUID_A))
    expect(arrowCopy.fields['targetAnnotation']).toBe(uuids.get(UUID_D))
  })

  it('drops an arrow whose source was not copied', () => {
    const list = read([shape(), arrow()])
    const { inputs } = cloneAnnotations([list[1]], NO_OFFSET, list)
    expect(inputs).toEqual([])
  })

  it('keeps a target the destination has, and drops the arrow otherwise', () => {
    const list = read([
      shape(),
      shape({ uuid: UUID_D, name: 'D' }),
      arrow({ targetAnnotation: UUID_D, targetPoint: undefined }),
    ])
    const copied = [list[0], list[2]]

    // Same network: the original target is still there.
    const same = paste(copied, list)
    const arrowCopy = getAnnotation(same.annotations, same.uuids.get(UUID_B)!)!
    expect(arrowCopy.fields['targetAnnotation']).toBe(UUID_D)

    // Another network has no such target: only the shape is pasted.
    const other = paste(copied, [])
    expect(other.annotations).toHaveLength(1)
    expect(other.uuids.has(UUID_B)).toBe(false)
  })

  it('copies a nested group before the group that lists it', () => {
    const list = read([
      shape(),
      group(UUID_C, { uuid: UUID_D, name: 'Outer', z: '3' }),
      group(UUID_A),
    ])
    const { annotations, uuids } = paste(list, [])

    const outer = getAnnotation(annotations, uuids.get(UUID_D)!)
    expect(outer?.fields['memberUUIDs']).toBe(uuids.get(UUID_C))
    expect(annotations).toHaveLength(3)
  })

  it('leaves out a group none of whose members is copied', () => {
    const list = read([shape(), group(UUID_D)])
    const { annotations, uuids } = paste(list, [])

    expect(uuids.has(UUID_C)).toBe(false)
    expect(annotations).toHaveLength(1)
  })

  it('copies a group with its members and remaps memberUUIDs and parent', () => {
    const list = read([
      shape({ parent: UUID_C }),
      shape({ uuid: UUID_B, name: 'B', parent: UUID_C }),
      group(`${UUID_A},${UUID_B}`),
    ])
    const { annotations, uuids } = paste(list, [])

    const groupCopy = getAnnotation(annotations, uuids.get(UUID_C)!)!
    expect(groupCopy.fields['memberUUIDs']).toBe(
      `${uuids.get(UUID_A)},${uuids.get(UUID_B)}`,
    )
    expect(
      getAnnotation(annotations, uuids.get(UUID_A)!)!.fields['parent'],
    ).toBe(uuids.get(UUID_C))
    // Groups come last
    expect(annotations[annotations.length - 1].uuid).toBe(uuids.get(UUID_C))
  })

  it('keeps a group whose members name it by parent only', () => {
    const list = read([
      shape({ parent: UUID_C }),
      shape({ uuid: UUID_B, name: 'B', parent: UUID_C }),
      pipe({
        type: `${CLASS}.GroupAnnotation`,
        uuid: UUID_C,
        canvas: 'foreground',
        name: 'Group 1',
        x: '0.0',
        y: '0.0',
        z: '2',
      }),
    ])
    const { annotations, uuids } = paste(list, [])

    expect(annotations).toHaveLength(3)
    const groupCopy = getAnnotation(annotations, uuids.get(UUID_C)!)!
    expect(groupCopy.fields['memberUUIDs']).toBeUndefined()
    for (const member of [UUID_A, UUID_B]) {
      expect(
        getAnnotation(annotations, uuids.get(member)!)!.fields['parent'],
      ).toBe(uuids.get(UUID_C))
    }
  })

  it('keeps a group that lists an uncopied member and has a copied parent-only one', () => {
    const list = read([shape({ parent: UUID_C }), group(UUID_D)])
    const { annotations, uuids } = paste(list, [])

    expect(annotations).toHaveLength(2)
    expect(
      getAnnotation(annotations, uuids.get(UUID_A)!)!.fields['parent'],
    ).toBe(uuids.get(UUID_C))
  })

  it('drops the parent of a member copied without its group', () => {
    const list = read([shape({ parent: UUID_C }), group(UUID_A)])
    const { annotations, uuids } = paste([list[0]], list)
    const copy = getAnnotation(annotations, uuids.get(UUID_A)!)!
    expect(copy.fields['parent']).toBeUndefined()
  })

  it('moves positions and arrow points by the offset, not targetNode', () => {
    const list = read([
      shape(),
      arrow(),
      arrow({
        uuid: UUID_D,
        name: 'Arrow 2',
        targetPoint: undefined,
        targetNode: '5.0,-5.0',
      }),
    ])
    const { annotations, uuids } = paste(list, [], { x: 15, y: 30 })

    const copy = (uuid: string) => getAnnotation(annotations, uuids.get(uuid)!)!
    expect(copy(UUID_A).fields['x']).toBe(315)
    expect(copy(UUID_A).fields['y']).toBe(680.5)
    expect(copy(UUID_B).fields['targetPoint']).toBe('25,50')
    // targetNode names a node by its centre: the copy points at the same node.
    expect(copy(UUID_D).fields['targetNode']).toBe('5.0,-5.0')
  })

  it('keeps a node arrow on its node through repeated pastes', () => {
    const list = read([
      shape(),
      arrow({ targetPoint: undefined, targetNode: '0,0' }),
    ])
    const nodes = [{ id: 'n1', x: 0, y: 0, width: 35, height: 35 }]
    for (const step of [15, 30, 45]) {
      const { annotations, uuids } = paste(list, [], { x: step, y: step })
      const copy = getAnnotation(annotations, uuids.get(UUID_B)!)!
      expect(nodeAtPoint(nodes, nodeTargetOf(copy)!)).toBe('n1')
    }
  })

  it('keeps the paint order of the copies', () => {
    // z=0 is the front: B is in front of A.
    const list = read([
      shape({ z: '1' }),
      shape({ uuid: UUID_B, name: 'B', z: '0' }),
    ])
    const { annotations, uuids } = paste(list, [])
    const z = (uuid: string) =>
      getAnnotation(annotations, uuids.get(uuid)!)!.fields['z']
    expect(z(UUID_B)).toBe(0)
    expect(z(UUID_A)).toBe(1)
  })
})
