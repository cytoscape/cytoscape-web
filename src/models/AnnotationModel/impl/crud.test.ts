// @vitest-environment node
import { describe, expect, it } from 'vitest'

import type { Annotation, AnnotationInput } from '../Annotation'
import {
  addAnnotation,
  addAnnotations,
  deleteAnnotation,
  deleteAnnotations,
  getAnnotation,
  listAnnotations,
  moveBackward,
  moveForward,
  moveToBack,
  moveToCanvas,
  moveToFront,
  paintOrder,
  reorderAnnotation,
  updateAnnotation,
} from './crud'
import { readAnnotations } from './parse'
import { serializeAnnotations } from './serialize'
import {
  arrow,
  CLASS,
  pipe,
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from './testFixtures'

const UUID_D = '9a2f4c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b'

const read = (strings: string[]): Annotation[] =>
  readAnnotations(strings).annotations

const rect = (uuid: string, z: string, canvas = 'foreground'): string =>
  shape({ uuid, z, canvas, name: uuid.slice(0, 4) })

const shapeInput = (fields: Record<string, unknown> = {}): AnnotationInput => ({
  type: 'Shape',
  canvas: 'foreground',
  fields: {
    name: 'Box',
    x: 1,
    y: 2,
    width: 10,
    height: 20,
    shapeType: 'RECTANGLE',
    ...(fields as Record<string, string | number>),
  },
})

/** uuids of a canvas, back to front. */
const stack = (
  list: readonly Annotation[],
  canvas: 'foreground' | 'background',
) => paintOrder(list, canvas).map((i) => list[i].uuid)

describe('read API', () => {
  const list = read([shape(), arrow()])

  it('gets by uuid without case and returns undefined when absent (AR1)', () => {
    expect(getAnnotation(list, UUID_A.toUpperCase())?.uuid).toBe(UUID_A)
    expect(getAnnotation(list, UUID_C)).toBeUndefined()
  })

  it('lists in list order, with raw and fields (AR2, AR3)', () => {
    const all = listAnnotations(list)
    expect(all.map((a) => a.uuid)).toEqual([UUID_A, UUID_B])
    expect(all[0].raw).toBe(shape())
    expect(all[0].fields.width).toBe(285.3)
  })
})

describe('add', () => {
  it('appends at the front of its canvas with a generated uuid (AW3, AW4)', () => {
    const list = read([rect(UUID_A, '0')])
    const result = addAnnotation(list, shapeInput())
    expect(result.ok).toBe(true)
    const uuid = result.value as string
    expect(uuid).toMatch(/^[0-9a-f-]{36}$/)
    expect(result.annotations.map((a) => a.uuid)).toEqual([UUID_A, uuid])
    expect(stack(result.annotations, 'foreground')).toEqual([UUID_A, uuid])
    const added = getAnnotation(result.annotations, uuid) as Annotation
    expect(added.fields.z).toBe(0)
    expect(added.raw).toBe(
      pipe({
        uuid,
        type: `${CLASS}.ShapeAnnotation`,
        canvas: 'foreground',
        name: 'Box',
        x: '1',
        y: '2',
        z: '0',
        width: '10',
        height: '20',
        shapeType: 'RECTANGLE',
      }),
    )
    expect(getAnnotation(result.annotations, UUID_A)?.fields.z).toBe(1)
  })

  it('rejects an unknown type, a bad canvas, a bad or used uuid, a missing field (AT3, AF2, AW3, AF4)', () => {
    const list = read([shape()])
    const code = (input: unknown) =>
      addAnnotation(list, input as AnnotationInput).diagnostics.map(
        (d) => d.code,
      )
    expect(code({ ...shapeInput(), type: 'Unknown' })).toEqual([
      'UNKNOWN_ANNOTATION_TYPE',
    ])
    expect(code({ ...shapeInput(), canvas: 'middle' })).toEqual([
      'INVALID_CANVAS',
    ])
    expect(code({ ...shapeInput(), uuid: 'nope' })).toEqual(['MALFORMED_UUID'])
    expect(code({ ...shapeInput(), uuid: UUID_A })).toEqual(['UUID_COLLISION'])
    expect(code(shapeInput({ width: undefined }))).toContain(
      'MISSING_REQUIRED_FIELD',
    )
    expect(code(shapeInput({ width: 'wide' }))).toEqual(['FIELD_TYPE_MISMATCH'])
    expect(code(shapeInput({ shapeType: 'CUSTOM' }))).toEqual([
      'MISSING_REQUIRED_FIELD',
    ])
  })

  it('rejects | or = in a value instead of escaping it (AS4)', () => {
    const result = addAnnotation(read([]), shapeInput({ name: 'a|b' }))
    expect(result.ok).toBe(false)
    expect(result.diagnostics[0].code).toBe('PARSE_FAILURE')
  })

  it('checks arrow targets and references (AF12, AF13, AF14)', () => {
    const list = read([shape()])
    const arrowInput = (fields: Record<string, string>): AnnotationInput => ({
      type: 'Arrow',
      canvas: 'foreground',
      fields: { name: 'A', x: 0, y: 0, ...fields },
    })
    const codes = (fields: Record<string, string>) =>
      addAnnotation(list, arrowInput(fields)).diagnostics.map((d) => d.code)
    expect(codes({ sourceAnnotation: UUID_A, targetPoint: '1,2' })).toEqual([])
    expect(codes({ sourceAnnotation: UUID_A })).toEqual([
      'MISSING_ARROW_TARGET',
    ])
    expect(
      codes({
        sourceAnnotation: UUID_A,
        targetPoint: '1,2',
        targetNode: '3,4',
      }),
    ).toEqual(['AMBIGUOUS_ARROW_TARGET'])
    expect(codes({ sourceAnnotation: UUID_C, targetPoint: '1,2' })).toEqual([
      'UNRESOLVED_ANNOTATION_REFERENCE',
    ])
    expect(
      codes({ sourceAnnotation: UUID_A, targetAnnotation: UUID_C }),
    ).toEqual(['UNRESOLVED_ANNOTATION_REFERENCE'])
    expect(codes({ sourceAnnotation: UUID_A, targetNode: 'x' })).toEqual([
      'FIELD_TYPE_MISMATCH',
    ])
  })

  it('adds a batch all or nothing, errors carrying the input index (AW2)', () => {
    const list = read([])
    const good = addAnnotations(list, [shapeInput(), shapeInput()])
    expect(good.ok).toBe(true)
    expect(good.value).toHaveLength(2)
    const bad = addAnnotations(list, [shapeInput(), shapeInput({ x: 'left' })])
    expect(bad.ok).toBe(false)
    expect(bad.annotations).toBe(list)
    expect(bad.diagnostics.map((d) => d.index)).toEqual([1])
  })

  it('lets a batch arrow point at a shape added earlier in the batch', () => {
    const result = addAnnotations(read([]), [
      { ...shapeInput(), uuid: UUID_A },
      {
        type: 'Arrow',
        canvas: 'foreground',
        fields: {
          name: 'A',
          x: 0,
          y: 0,
          sourceAnnotation: UUID_A,
          targetPoint: '1,2',
        },
      },
    ])
    expect(result.ok).toBe(true)
  })

  it('puts a batch at the front of each canvas in input order', () => {
    const list = read([
      rect(UUID_A, '0'),
      rect(UUID_B, '1'),
      rect(UUID_C, '0', 'background'),
    ])
    const result = addAnnotations(list, [
      shapeInput(),
      { ...shapeInput(), canvas: 'background' },
      shapeInput(),
    ])
    const [first, onBackground, last] = result.value ?? []
    const next = result.annotations
    const order = (canvas: 'foreground' | 'background'): string[] =>
      paintOrder(next, canvas).map((i) => next[i].uuid)
    expect(order('foreground')).toEqual([UUID_B, UUID_A, first, last])
    expect(order('background')).toEqual([UUID_C, onBackground])
    expect(next.map((a) => a.fields['z'])).toEqual([2, 3, 1, 1, 0, 0])
  })

  it('adds 4,000 annotations to a list of 1,000 in under 500 ms', () => {
    const inputs = (count: number): AnnotationInput[] =>
      Array.from({ length: count }, (_, i) => ({
        ...shapeInput(),
        canvas: i % 2 === 0 ? 'foreground' : 'background',
      }))
    const list = addAnnotations(read([]), inputs(1000)).annotations
    const started = performance.now()
    const result = addAnnotations(list, inputs(4000))
    const elapsed = performance.now() - started
    expect(result.ok).toBe(true)
    expect(result.annotations).toHaveLength(5000)
    expect(elapsed).toBeLessThan(500)
  })
})

describe('update', () => {
  it('merges fields: overwrite, add, delete with undefined (AW6)', () => {
    const list = read([shape({ fillColor: '-1' })])
    const result = updateAnnotation(list, UUID_A, {
      fields: { width: 1, label: 'new', fillColor: undefined },
    })
    expect(result.ok).toBe(true)
    const a = result.value as Annotation
    expect(a.fields.width).toBe(1)
    expect(a.fields.label).toBe('new')
    expect(a.fields).not.toHaveProperty('fillColor')
    // Unchanged numbers keep their text: 300.0 stays 300.0.
    expect(a.raw).toContain('|x=300.0|')
    expect(a.raw).toContain('|width=1|')
  })

  it('round-trips the panel-edited image and arrow head fields', () => {
    const added = addAnnotation(read([shape(), arrow()]), {
      type: 'Image',
      canvas: 'foreground',
      fields: { name: 'Pic', x: 0, y: 0, width: 10, height: 10, URL: 'u' },
    })
    expect(added.ok).toBe(true)
    const image = { uuid: added.value as string }
    let list = updateAnnotation(added.annotations, image.uuid, {
      fields: { brightness: -40, contrast: 75 },
    }).annotations
    list = updateAnnotation(list, UUID_B, {
      fields: {
        lineColor: 0x80ff0000 | 0,
        sourceColor: 0x4000ff00,
        targetColor: 0xff0000ff | 0,
      },
    }).annotations
    const back = read(serializeAnnotations(list))
    const fields = (uuid: string) => getAnnotation(back, uuid)?.fields
    expect(fields(image.uuid)).toMatchObject({ brightness: -40, contrast: 75 })
    expect(fields(UUID_B)).toMatchObject({
      lineColor: 0x80ff0000 | 0,
      sourceColor: 0x4000ff00,
      targetColor: 0xff0000ff | 0,
    })
  })

  it('rejects uuid and type changes and an unknown uuid (AW8, AW10)', () => {
    const list = read([shape()])
    expect(
      updateAnnotation(list, UUID_A, { fields: { uuid: UUID_C } })
        .diagnostics[0].code,
    ).toBe('IMMUTABLE_FIELD')
    expect(
      updateAnnotation(list, UUID_A, { fields: { type: 'TEXT' } })
        .diagnostics[0].code,
    ).toBe('IMMUTABLE_FIELD')
    expect(updateAnnotation(list, UUID_C, {}).diagnostics[0].code).toBe(
      'ANNOTATION_NOT_FOUND',
    )
  })

  it('re-validates the merge atomically (AW7)', () => {
    const list = read([shape()])
    const result = updateAnnotation(list, UUID_A, {
      fields: { x: 5, height: undefined },
    })
    expect(result.ok).toBe(false)
    expect(result.annotations).toBe(list)
  })

  it('still moves an annotation that was read with a problem', () => {
    const list = read([shape({ name: undefined })])
    expect(updateAnnotation(list, UUID_A, { fields: { x: 5 } }).ok).toBe(true)
  })

  it('lets an Unknown annotation move but not change its payload (AT3)', () => {
    const list = read([shape({ type: 'org.example.Plugin', secret: 'keep' })])
    const moved = updateAnnotation(list, UUID_A, { fields: { x: 9 } })
    expect(moved.ok).toBe(true)
    expect(moved.value?.raw).toContain('|secret=keep')
    expect(moved.value?.raw).toContain('|type=org.example.Plugin|')
    expect(updateAnnotation(list, UUID_A, { fields: { secret: 'x' } }).ok).toBe(
      false,
    )
  })

  it('moves canvas through patch.canvas (AW9)', () => {
    const list = read([rect(UUID_A, '0'), rect(UUID_B, '0', 'background')])
    const result = updateAnnotation(list, UUID_A, { canvas: 'background' })
    expect(result.ok).toBe(true)
    expect(stack(result.annotations, 'background')).toEqual([UUID_B, UUID_A])
  })
})

describe('delete', () => {
  it('cascades to arrows from or to the deleted annotation, transitively (AW11, AW12)', () => {
    const list = read([
      shape(),
      arrow(),
      arrow({
        uuid: UUID_C,
        sourceAnnotation: UUID_B,
        targetPoint: '1.0,1.0',
      }),
      rect(UUID_D, '3'),
    ])
    const result = deleteAnnotation(list, UUID_A)
    expect(result.ok).toBe(true)
    expect(result.value?.cascaded).toEqual([UUID_B, UUID_C])
    expect(result.annotations.map((a) => a.uuid)).toEqual([UUID_D])
  })

  it('rejects an unknown uuid without change (AW10)', () => {
    const list = read([shape()])
    const result = deleteAnnotations(list, [UUID_A, UUID_C])
    expect(result.ok).toBe(false)
    expect(result.annotations).toBe(list)
  })

  it('drops the uuid from a group member list', () => {
    const group = pipe({
      type: `${CLASS}.GroupAnnotation`,
      uuid: UUID_C,
      canvas: 'foreground',
      name: 'G',
      x: '0',
      y: '0',
      z: '2',
      memberUUIDs: `${UUID_A},${UUID_D}`,
    })
    const list = read([group, rect(UUID_A, '1'), rect(UUID_D, '0')])
    const result = deleteAnnotation(list, UUID_A)
    expect(getAnnotation(result.annotations, UUID_C)?.fields.memberUUIDs).toBe(
      UUID_D,
    )
  })

  describe('a group left with no members', () => {
    const UUID_E = 'e0000000-0000-4000-8000-00000000000e'
    const groupOf = (uuid: string, z: string, members: string[]): string =>
      pipe({
        type: `${CLASS}.GroupAnnotation`,
        uuid,
        canvas: 'foreground',
        name: uuid.slice(0, 4),
        x: '0',
        y: '0',
        z,
        memberUUIDs: members.join(','),
      })
    // Outer group C holds inner group E and rect D; E holds rects A and B.
    const nested = () =>
      read([
        groupOf(UUID_C, '4', [UUID_E, UUID_D]),
        groupOf(UUID_E, '3', [UUID_A, UUID_B]),
        rect(UUID_A, '2'),
        rect(UUID_B, '1'),
        rect(UUID_D, '0'),
      ])
    const uuids = (list: readonly Annotation[]) => list.map((a) => a.uuid)

    it('is deleted with its last member, recursively, member by member', () => {
      let list: readonly Annotation[] = nested()

      let result = deleteAnnotation(list, UUID_A)
      expect(result.ok).toBe(true)
      expect(uuids(result.annotations)).toEqual([
        UUID_C,
        UUID_E,
        UUID_B,
        UUID_D,
      ])
      expect(result.value?.cascaded).toEqual([])
      list = result.annotations

      result = deleteAnnotation(list, UUID_B)
      expect(uuids(result.annotations)).toEqual([UUID_C, UUID_D])
      expect(result.value?.cascaded).toEqual([UUID_E])
      expect(
        getAnnotation(result.annotations, UUID_C)?.fields.memberUUIDs,
      ).toBe(UUID_D)
      list = result.annotations

      result = deleteAnnotation(list, UUID_D)
      expect(result.annotations).toEqual([])
      expect(result.value?.cascaded).toEqual([UUID_C])
    })

    it('removes every emptied ancestor in one delete', () => {
      const result = deleteAnnotations(nested(), [UUID_A, UUID_B, UUID_D])
      expect(result.annotations).toEqual([])
      expect(result.value?.cascaded).toEqual([UUID_C, UUID_E])
    })

    it('deletes arrows that point at an emptied group', () => {
      const UUID_F = 'f0000000-0000-4000-8000-00000000000f'
      const list = [
        ...nested(),
        ...read([
          arrow({
            uuid: UUID_F,
            sourceAnnotation: UUID_D,
            targetAnnotation: UUID_E,
            targetPoint: undefined,
          }),
        ]),
      ]
      const result = deleteAnnotations(list, [UUID_A, UUID_B])
      expect(uuids(result.annotations)).toEqual([UUID_C, UUID_D])
      expect(result.value?.cascaded).toEqual([UUID_E, UUID_F])
    })
  })
})

describe('z-order and canvas (AO)', () => {
  // Desktop paints descending z: z=0 is the front-most.
  const list = read([
    rect(UUID_A, '2'),
    rect(UUID_B, '0'),
    rect(UUID_C, '1'),
    rect(UUID_D, '0', 'background'),
  ])

  it('orders a canvas by z, back to front', () => {
    expect(stack(list, 'foreground')).toEqual([UUID_A, UUID_C, UUID_B])
  })

  it('reorders within the canvas and rewrites z (AO2, AO3)', () => {
    const result = reorderAnnotation(list, UUID_B, 0)
    expect(result.value).toEqual({ oldIndex: 2 })
    expect(stack(result.annotations, 'foreground')).toEqual([
      UUID_B,
      UUID_A,
      UUID_C,
    ])
    expect(
      ['z', 'z', 'z'].map((_, i) => result.annotations[i].fields.z),
    ).toEqual([1, 2, 0])
    expect(stack(result.annotations, 'background')).toEqual([UUID_D])
    // An annotation whose z did not change keeps its string.
    expect(result.annotations[3]).toBe(list[3])
  })

  it('rejects an index outside the canvas (AO4)', () => {
    expect(reorderAnnotation(list, UUID_B, 3).diagnostics[0].code).toBe(
      'INVALID_INDEX',
    )
    expect(reorderAnnotation(list, UUID_B, -1).ok).toBe(false)
  })

  it('moves to front, back, forward, backward; no-ops at the ends (AO7)', () => {
    expect(stack(moveToBack(list, UUID_B).annotations, 'foreground')).toEqual([
      UUID_B,
      UUID_A,
      UUID_C,
    ])
    expect(stack(moveToFront(list, UUID_A).annotations, 'foreground')).toEqual([
      UUID_C,
      UUID_B,
      UUID_A,
    ])
    expect(stack(moveForward(list, UUID_A).annotations, 'foreground')).toEqual([
      UUID_C,
      UUID_A,
      UUID_B,
    ])
    expect(stack(moveBackward(list, UUID_C).annotations, 'foreground')).toEqual(
      [UUID_C, UUID_A, UUID_B],
    )
    const top = moveForward(list, UUID_B)
    expect(top.ok).toBe(true)
    expect(serializeAnnotations(top.annotations)).toEqual(
      serializeAnnotations(list),
    )
    expect(moveBackward(list, UUID_A).annotations).toEqual(list)
  })

  it('moves to the front of the other canvas and closes the gap (AO5)', () => {
    const result = moveToCanvas(list, UUID_A, 'background')
    expect(result.value).toEqual({ oldCanvas: 'foreground', oldIndex: 0 })
    expect(stack(result.annotations, 'background')).toEqual([UUID_D, UUID_A])
    expect(stack(result.annotations, 'foreground')).toEqual([UUID_C, UUID_B])
    expect(getAnnotation(result.annotations, UUID_A)?.fields.z).toBe(0)
    expect(getAnnotation(result.annotations, UUID_D)?.fields.z).toBe(1)
    expect(getAnnotation(result.annotations, UUID_C)?.fields.z).toBe(1)
    expect(getAnnotation(result.annotations, UUID_A)?.raw).toContain(
      'canvas=background',
    )
  })
})

describe('numeric text on write', () => {
  it('writes a number over an empty or non-decimal original', () => {
    for (const [text, value] of [
      ['', 0],
      ['   ', 0],
      ['0x10', 16],
    ] as const) {
      const list = read([shape({ x: text })])
      const result = updateAnnotation(list, UUID_A, { fields: { x: value } })
      expect(result.ok).toBe(true)
      expect(result.value?.raw).toContain(`|x=${value}|`)
    }
  })

  it('writes z=0 over an empty z on a move', () => {
    const list = read([shape({ z: '' })])
    const result = moveToFront(list, UUID_A)
    expect(result.ok).toBe(true)
    expect(result.annotations[0].raw).toContain('|z=0|')
  })

  it('repairs a non-integer z', () => {
    const list = read([shape({ z: '1.0' })])
    const result = updateAnnotation(list, UUID_A, { fields: { z: 1 } })
    expect(result.ok).toBe(true)
    expect(result.value?.raw).toContain('|z=1|')
  })
})

describe('non-integer z', () => {
  it('sorts to the back and is rewritten by a renumber', () => {
    const list = read([
      shape({ uuid: UUID_A, z: '1.0' }),
      shape({ uuid: UUID_B, z: '2' }),
    ])
    expect(stack(list, 'foreground')).toEqual([UUID_A, UUID_B])
    const added = addAnnotation(read([shape({ z: '1.0' })]), shapeInput())
    expect(added.ok).toBe(true)
    expect(getAnnotation(added.annotations, UUID_A)?.raw).toContain('|z=1|')
  })

  it('rejects a z given as non-integer text', () => {
    const result = updateAnnotation(read([shape()]), UUID_A, {
      fields: { z: '1.0' },
    })
    expect(result.ok).toBe(false)
    expect(result.diagnostics[0].code).toBe('FIELD_TYPE_MISMATCH')
  })
})

describe('write checks', () => {
  it('checks baseline numbers and z on an Unknown annotation', () => {
    const list = read([shape({ type: 'org.example.Plugin' })])
    const result = updateAnnotation(list, UUID_A, {
      fields: { x: 'left', z: 1.5 },
    })
    expect(result.ok).toBe(false)
    expect(result.diagnostics.map((d) => d.code)).toEqual([
      'FIELD_TYPE_MISMATCH',
      'FIELD_TYPE_MISMATCH',
    ])
  })

  it('rejects removing z', () => {
    const result = updateAnnotation(read([shape()]), UUID_A, {
      fields: { z: undefined },
    })
    expect(result.ok).toBe(false)
    expect(result.diagnostics[0].code).toBe('MISSING_REQUIRED_FIELD')
  })

  it('writes a field named like an Object.prototype member', () => {
    const added = addAnnotation([], shapeInput({ toString: 'abc' }))
    expect(added.ok).toBe(true)
    expect(added.annotations[0].raw).toContain('|toString=abc')
    const list = read([shape({ constructor: 'abc' })])
    const moved = updateAnnotation(list, UUID_A, { fields: { x: 1 } })
    expect(moved.value?.raw).toContain('|constructor=abc')
  })

  it('rejects a type named like an Object.prototype member', () => {
    const result = addAnnotation([], {
      ...shapeInput(),
      type: 'toString' as AnnotationInput['type'],
    })
    expect(result.ok).toBe(false)
    expect(result.diagnostics[0].code).toBe('UNKNOWN_ANNOTATION_TYPE')
  })
})

describe('delete renumbering', () => {
  it('leaves the canvas with no deletion untouched', () => {
    const list = read([
      rect(UUID_A, '0'),
      rect(UUID_B, '0'),
      rect(UUID_C, '0', 'background'),
    ])
    const result = deleteAnnotations(list, [UUID_C])
    expect(result.ok).toBe(true)
    expect(serializeAnnotations(result.annotations)).toEqual(
      serializeAnnotations(list.slice(0, 2)),
    )
    expect(deleteAnnotations(list, []).annotations).toEqual(list)
  })
})
