// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { readAnnotations } from '../../../../models/AnnotationModel'
import {
  arrow,
  CLASS,
  pipe,
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from '../../../../models/AnnotationModel/impl/testFixtures'
import {
  handleAt,
  hitTest,
  insideRect,
  moveUpdates,
  pressTarget,
  resizedBox,
  resizeUpdates,
  rotateUpdates,
  unionBox,
} from './annotationEditing'
import type { Box } from './annotationPainter'

const text = pipe({
  type: `${CLASS}.TextAnnotation`,
  uuid: UUID_B,
  canvas: 'foreground',
  name: 'T',
  x: '0.0',
  y: '0.0',
  z: '1',
  text: 'hi',
  fontSize: '12',
})

const listOf = (...strings: string[]) => readAnnotations(strings).annotations

const boxes = (entries: [string, Box][]) =>
  new Map(entries.map(([uuid, box]) => [uuid.toLowerCase(), box]))

describe('annotation editing geometry', () => {
  const list = listOf(
    shape({ x: '0.0', y: '0.0', width: '100', height: '50', z: '0' }),
    text,
  )
  const b = boxes([
    [UUID_A, { x: 0, y: 0, width: 100, height: 50 }],
    [UUID_B, { x: 0, y: 0, width: 20, height: 14 }],
  ])

  it('hits the front-most annotation (lowest z) first', () => {
    expect(hitTest(list, b, { x: 5, y: 5 })).toBe(UUID_A)
    expect(hitTest(list, b, { x: 90, y: 40 })).toBe(UUID_A)
    expect(hitTest(list, b, { x: 200, y: 200 })).toBeUndefined()
  })

  it('hits an axis-aligned arrow within a few screen pixels', () => {
    const flat = listOf(
      shape({ x: '0.0', y: '0.0', width: '10', height: '10', z: '2' }),
      arrow({ targetPoint: '100.0,5.0', z: '1', lineThickness: '1' }),
      arrow({
        uuid: UUID_C,
        targetPoint: '5.0,300.0',
        z: '1',
        lineThickness: '20',
      }),
    )
    const fb = boxes([
      [UUID_A, { x: 0, y: 0, width: 10, height: 10 }],
      // Horizontal and vertical: one side of each box is 0.
      [UUID_B, { x: 10, y: 5, width: 90, height: 0 }],
      [UUID_C, { x: 5, y: 200, width: 0, height: 100 }],
    ])
    // 3 screen pixels off the line, at zoom 1 and zoom 4.
    expect(pressTarget(flat, fb, [], { x: 50, y: 8 }, 1)).toEqual({
      kind: 'annotation',
      uuid: UUID_B,
    })
    expect(pressTarget(flat, fb, [], { x: 50, y: 5.75 }, 4)).toEqual({
      kind: 'annotation',
      uuid: UUID_B,
    })
    expect(hitTest(flat, fb, { x: 50, y: 2 }, undefined, undefined, 1)).toBe(
      undefined,
    )
    expect(hitTest(flat, fb, { x: 50, y: 6 }, undefined, undefined, 1)).toBe(
      UUID_B,
    )
    // Far off the line misses.
    expect(pressTarget(flat, fb, [], { x: 50, y: 20 }, 1)).toBeUndefined()
    // A thick line (painted 10 wide) is hit anywhere on its stroke.
    expect(pressTarget(flat, fb, [], { x: 10, y: 250 }, 4)).toEqual({
      kind: 'annotation',
      uuid: UUID_C,
    })
  })

  it('selects the group of a grouped member', () => {
    const grouped = listOf(
      shape({ parent: UUID_C }),
      pipe({
        type: `${CLASS}.GroupAnnotation`,
        uuid: UUID_C,
        canvas: 'foreground',
        name: 'G',
        x: '0',
        y: '0',
        z: '1',
        memberUUIDs: UUID_A,
      }),
    )
    const gb = boxes([
      [UUID_A, { x: 300, y: 650.5, width: 285.3, height: 50.6 }],
    ])
    expect(hitTest(grouped, gb, { x: 310, y: 660 })).toBe(UUID_C)
  })

  it('rubber band takes only boxes fully inside', () => {
    expect(
      insideRect(list, b, { x: -1, y: -1, width: 30, height: 30 }),
    ).toEqual([UUID_B])
  })

  it('move shifts x and y', () => {
    expect(moveUpdates(list, [UUID_A], 10, -5)).toEqual([
      { uuid: UUID_A, patch: { fields: { x: 10, y: -5 } } },
    ])
    expect(moveUpdates(list, [UUID_A], 0, 0)).toEqual([])
  })

  it('resize scales a shape box and a text font size', () => {
    const from = unionBox(b, [UUID_A, UUID_B]) as Box
    const to = resizedBox(from, 'se', 100, 50)
    expect(to).toEqual({ x: 0, y: 0, width: 200, height: 100 })
    const updates = resizeUpdates(list, b, [UUID_A, UUID_B], from, to)
    expect(updates).toEqual([
      {
        uuid: UUID_A,
        patch: { fields: { x: 0, y: 0, width: 200, height: 100 } },
      },
      { uuid: UUID_B, patch: { fields: { x: 0, y: 0, fontSize: 24 } } },
    ])
  })

  it('Shift on a corner keeps the aspect ratio', () => {
    const from = { x: 0, y: 0, width: 100, height: 50 }
    expect(resizedBox(from, 'se', 100, 0, true)).toEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 100,
    })
    // Edge handles ignore Shift, as Desktop does.
    expect(resizedBox(from, 'e', 100, 0, true).height).toBe(50)
  })

  it('rotate orbits the centre and adds the angle', () => {
    const one = listOf(shape({ x: '0', y: '0', width: '100', height: '50' }))
    const ob = boxes([[UUID_A, { x: 0, y: 0, width: 100, height: 50 }]])
    expect(rotateUpdates(one, ob, [UUID_A], 90)).toEqual([
      { uuid: UUID_A, patch: { fields: { x: 0, y: 0, rotation: 90 } } },
    ])
    expect(rotateUpdates(one, ob, [UUID_A], -90)[0].patch.fields).toMatchObject(
      { rotation: 270 },
    )
  })

  it('finds the handle under the pointer', () => {
    const box = { x: 0, y: 0, width: 100, height: 50 }
    expect(handleAt(box, { x: 101, y: 51 }, 4)).toBe('se')
    expect(handleAt(box, { x: 50, y: -2 }, 4)).toBe('n')
    expect(handleAt(box, { x: 50, y: 25 }, 4)).toBeUndefined()
  })

  it('a node over a background annotation takes the press', () => {
    const behind = listOf(
      shape({ canvas: 'background', x: '0', y: '0', width: '100' }),
      pipe({
        type: `${CLASS}.TextAnnotation`,
        uuid: UUID_B,
        canvas: 'foreground',
        name: 'T',
        x: '200',
        y: '0',
        z: '0',
        text: 'hi',
      }),
    )
    const bb = boxes([
      [UUID_A, { x: 0, y: 0, width: 100, height: 50 }],
      [UUID_B, { x: 200, y: 0, width: 20, height: 14 }],
    ])
    const nodeAt = () => true
    expect(hitTest(behind, bb, { x: 50, y: 25 }, nodeAt)).toBeUndefined()
    expect(hitTest(behind, bb, { x: 50, y: 25 }, () => false)).toBe(UUID_A)
    // A foreground annotation still wins over the node.
    expect(hitTest(behind, bb, { x: 205, y: 5 }, nodeAt)).toBe(UUID_B)
  })

  it('a press inside a small selected Text box moves it, off its handles', () => {
    const small = listOf(text)
    const sb = boxes([[UUID_B, { x: 0, y: 0, width: 32, height: 14.8 }]])
    expect(pressTarget(small, sb, [UUID_B], { x: 16, y: 7.4 }, 1)).toEqual({
      kind: 'annotation',
      uuid: UUID_B,
    })
    expect(pressTarget(small, sb, [UUID_B], { x: 8, y: 7.4 }, 1)).toEqual({
      kind: 'annotation',
      uuid: UUID_B,
    })
    expect(pressTarget(small, sb, [UUID_B], { x: 33, y: 15 }, 1)).toMatchObject(
      { kind: 'handle', handle: 'se' },
    )
  })

  it('a group naming members only in memberUUIDs is selected as one', () => {
    const grouped = listOf(
      shape({ x: '0', y: '0' }),
      pipe({
        type: `${CLASS}.GroupAnnotation`,
        uuid: UUID_C,
        canvas: 'foreground',
        name: 'G',
        x: '0',
        y: '0',
        z: '1',
        memberUUIDs: UUID_A,
      }),
    )
    const gb = boxes([
      [UUID_A, { x: 0, y: 0, width: 10, height: 10 }],
      [UUID_C, { x: 0, y: 0, width: 10, height: 10 }],
    ])
    expect(hitTest(grouped, gb, { x: 5, y: 5 })).toBe(UUID_C)
    expect(
      insideRect(grouped, gb, { x: -1, y: -1, width: 20, height: 20 }),
    ).toEqual([UUID_C])
  })
})
