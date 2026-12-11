// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { readAnnotations } from '../../models/AnnotationModel'
import {
  CLASS,
  pipe,
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from '../../models/AnnotationModel/impl/testFixtures'
import { annotationTree, type AnnotationTreeNode } from './annotationTree'

const UUID_D = 'd0d0d0d0-1111-4222-8333-444444444444'

const names = (nodes: readonly AnnotationTreeNode[]): unknown[] =>
  nodes.map((n) =>
    n.children.length > 0
      ? [n.annotation.fields['name'], names(n.children)]
      : n.annotation.fields['name'],
  )

const group = (members: string, z = '9'): string =>
  pipe({
    type: `${CLASS}.GroupAnnotation`,
    uuid: UUID_C,
    canvas: 'foreground',
    name: 'G',
    x: '0',
    y: '0',
    z,
    memberUUIDs: members,
  })

describe('annotationTree', () => {
  it('lists one canvas front-most first', () => {
    const { annotations } = readAnnotations([
      shape({ name: 'back', z: '2' }),
      shape({ uuid: UUID_B, name: 'front', z: '0' }),
      shape({ uuid: UUID_D, name: 'bg', canvas: 'background', z: '0' }),
    ])
    expect(names(annotationTree(annotations, 'foreground'))).toEqual([
      'front',
      'back',
    ])
    expect(names(annotationTree(annotations, 'background'))).toEqual(['bg'])
  })

  it('nests members under their group, placed at its front-most member', () => {
    const { annotations } = readAnnotations([
      shape({ name: 'A', z: '2', parent: UUID_C }),
      shape({ uuid: UUID_B, name: 'B', z: '0', parent: UUID_C }),
      shape({ uuid: UUID_D, name: 'D', z: '1' }),
      group(`${UUID_A},${UUID_B}`),
    ])
    expect(names(annotationTree(annotations, 'foreground'))).toEqual([
      ['G', ['B', 'A']],
      'D',
    ])
  })

  it('shows a group under both layers when its members span both', () => {
    const { annotations } = readAnnotations([
      shape({ name: 'A', z: '0', parent: UUID_C }),
      shape({
        uuid: UUID_B,
        name: 'B',
        z: '0',
        canvas: 'background',
        parent: UUID_C,
      }),
      group(`${UUID_A},${UUID_B}`),
    ])
    expect(names(annotationTree(annotations, 'foreground'))).toEqual([
      ['G', ['A']],
    ])
    expect(names(annotationTree(annotations, 'background'))).toEqual([
      ['G', ['B']],
    ])
  })

  it('drops an empty group and survives a parent cycle', () => {
    const { annotations } = readAnnotations([
      group(''),
      shape({ name: 'A', z: '0', parent: UUID_B }),
      shape({ uuid: UUID_B, name: 'B', z: '1', parent: UUID_A }),
    ])
    expect(names(annotationTree(annotations, 'foreground'))).toEqual(['A', 'B'])
  })
})
