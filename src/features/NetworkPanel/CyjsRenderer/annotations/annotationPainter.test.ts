// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { readAnnotations } from '../../../../models/AnnotationModel'
import {
  annotationFixtures,
  annotationsOf,
  arrow,
  CLASS,
  pipe,
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from '../../../../models/AnnotationModel/impl/testFixtures'

const images = vi.hoisted(() => ({
  entries: new Map<string, { state: string; image?: unknown }>(),
}))

vi.mock('./annotationImages', () => ({
  isDrawableUrl: (url: string) => /^(https?:|data:)/i.test(url),
  requestImage: (url: string) =>
    images.entries.get(url) ?? { state: 'loading' },
}))

import { paintAnnotations } from './annotationPainter'

/** One recorded call or property assignment on a 2D context. */
type Call = { op: string; args: unknown[] }

/**
 * A 2D context that records every call and property set, in order.
 * `measureText` returns half the font size per character.
 */
const recordingContext = (): any => {
  const calls: Call[] = []
  const state: Record<string, unknown> = { font: '10px sans-serif' }
  const stack: Record<string, unknown>[] = []
  const ctx: any = new Proxy(state, {
    get(target, prop: string) {
      if (prop === 'calls') return calls
      if (prop === 'measureText') {
        return (text: string) => {
          const font = String(target.font)
          const size = parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1])
          return { width: text.length * size * 0.5 }
        }
      }
      if (prop === 'save') return () => stack.push({ ...target })
      if (prop === 'restore')
        return () => {
          const saved = stack.pop()
          if (saved !== undefined) Object.assign(target, saved)
        }
      if (prop in target) return target[prop]
      return (...args: unknown[]) => {
        calls.push({ op: prop, args })
        return undefined
      }
    },
    set(target, prop: string, value) {
      target[prop] = value
      calls.push({ op: `set:${prop}`, args: [value] })
      return true
    },
  })
  return ctx
}

const paint = (strings: string[], env = {}): { top: any; bottom: any } => {
  const top = recordingContext()
  const bottom = recordingContext()
  paintAnnotations(
    { top, bottom },
    readAnnotations(strings).annotations,
    env,
  )
  return { top, bottom }
}

const ops = (ctx: any, op: string): Call[] =>
  ctx.calls.filter((c: Call) => c.op === op)

/** The value `prop` held when the first `op` call was made. */
const valueAt = (ctx: any, op: string, prop: string): unknown => {
  let value: unknown
  for (const call of ctx.calls as Call[]) {
    if (call.op === `set:${prop}`) value = call.args[0]
    if (call.op === op) return value
  }
  return undefined
}

const text = (fields: Record<string, string | undefined>): string =>
  pipe({
    type: `${CLASS}.TextAnnotation`,
    uuid: UUID_C,
    canvas: 'foreground',
    name: 'Text',
    x: '10.0',
    y: '20.0',
    z: '0',
    text: 'Hello',
    color: '-16777216',
    fontFamily: 'Arial',
    fontSize: '12',
    fontStyle: '0',
    ...fields,
  })

const image = (fields: Record<string, string | undefined>): string =>
  pipe({
    type: `${CLASS}.ImageAnnotation`,
    uuid: UUID_C,
    canvas: 'foreground',
    name: 'Image',
    x: '0.0',
    y: '0.0',
    z: '0',
    width: '120.0',
    height: '60.0',
    opacity: '0.5',
    ...fields,
  })

beforeEach(() => {
  images.entries.clear()
})

describe('paintAnnotations: shapes', () => {
  it('draws V and DIAMOND as polygons', () => {
    for (const shapeType of ['V', 'DIAMOND']) {
      const { top } = paint([shape({ shapeType, edgeThickness: '1.0' })])
      expect(ops(top, 'lineTo').length).toBeGreaterThanOrEqual(3)
      expect(ops(top, 'stroke')).toHaveLength(1)
    }
  })

  it('rotates about the centre of the unrotated box', () => {
    const { top } = paint([
      shape({
        x: '0.0',
        y: '0.0',
        width: '100.0',
        height: '50.0',
        rotation: '90.0',
      }),
    ])
    expect(ops(top, 'rotate')[0].args[0]).toBeCloseTo(Math.PI / 2)
    expect(ops(top, 'translate')[0].args).toEqual([50, 25])
  })

  it('divides edgeThickness by the legacy zoom', () => {
    const { top } = paint([shape({ edgeThickness: '4.0', zoom: '2.0' })])
    expect(valueAt(top, 'stroke', 'lineWidth')).toBe(2)
  })
})

describe('paintAnnotations: text', () => {
  it('applies the fontStyle bitmask', () => {
    const { top } = paint([text({ fontStyle: '3' })])
    expect(valueAt(top, 'fillText', 'font')).toMatch(/^italic bold 12px /)
  })

  it('splits text on the literal two characters \\n', () => {
    const { top } = paint([text({ text: 'First line\\nSecond line' })])
    const lines = ops(top, 'fillText').map((c) => c.args[0])
    expect(lines).toEqual(['First line', 'Second line'])
    const ys = ops(top, 'fillText').map((c) => c.args[2] as number)
    expect(ys[1]).toBeGreaterThan(ys[0])
  })

  it('takes text opacity from the alpha byte of color', () => {
    // 0x80FF0000: red at alpha 128
    const { top } = paint([text({ color: String(0x80ff0000 | 0) })])
    expect(valueAt(top, 'fillText', 'fillStyle')).toBe(
      `rgba(255,0,0,${128 / 255})`,
    )
  })
})

describe('paintAnnotations: images', () => {
  it('draws a loaded http image into its box at its opacity', () => {
    const img = { naturalWidth: 10, naturalHeight: 10 }
    images.entries.set('https://example.org/a.png', {
      state: 'loaded',
      image: img,
    })
    const { top } = paint([image({ URL: 'https://example.org/a.png' })])
    const draw = ops(top, 'drawImage')
    expect(draw).toHaveLength(1)
    expect(draw[0].args).toEqual([img, 0, 0, 120, 60])
    expect(valueAt(top, 'drawImage', 'globalAlpha')).toBe(0.5)
  })

  it('draws a labelled placeholder for a file: URL', () => {
    const { top } = paint([image({ URL: 'file:/Users/someone/logo.png' })])
    expect(ops(top, 'drawImage')).toHaveLength(0)
    const labels = ops(top, 'fillText').map((c) => c.args[0])
    expect(labels).toContain('logo.png')
  })

  it('draws a placeholder for an image that failed to load', () => {
    images.entries.set('https://example.org/gone.png', { state: 'failed' })
    const { top } = paint([image({ URL: 'https://example.org/gone.png' })])
    expect(ops(top, 'fillText').map((c) => c.args[0])).toContain('gone.png')
  })
})

describe('paintAnnotations: arrows', () => {
  const source = shape({
    x: '0.0',
    y: '0.0',
    width: '100.0',
    height: '50.0',
    edgeThickness: '0.0',
  })

  it('draws a line from the source face to a target point', () => {
    const { top } = paint([
      source,
      arrow({ targetPoint: '300.0,25.0', lineThickness: '4.0' }),
    ])
    const moves = ops(top, 'moveTo').map((c) => c.args)
    const lines = ops(top, 'lineTo').map((c) => c.args)
    expect(moves).toContainEqual([100, 25])
    expect(lines).toContainEqual([300, 25])
  })

  it('draws every head type 0-8, filling the closed ones', () => {
    const filled = new Set([0, 1, 2, 3, 7])
    for (let type = 0; type <= 8; type++) {
      const { top } = paint([
        source,
        arrow({ targetPoint: '300.0,25.0', targetType: String(type) }),
      ])
      const headFills = ops(top, 'fill').length
      expect(headFills, `type ${type}`).toBe(filled.has(type) ? 1 : 0)
      // NONE draws only the line.
      const strokes = ops(top, 'stroke').length
      expect(strokes, `type ${type}`).toBe(
        type === 5 || filled.has(type) ? 1 : 2,
      )
    }
  })

  it('ends at the face of a target annotation', () => {
    const target = shape({
      uuid: UUID_C,
      x: '300.0',
      y: '0.0',
      width: '100.0',
      height: '50.0',
      edgeThickness: '0.0',
    })
    const { top } = paint([
      source,
      target,
      arrow({ targetPoint: undefined, targetAnnotation: UUID_C }),
    ])
    expect(ops(top, 'lineTo').map((c) => c.args)).toContainEqual([300, 25])
  })

  it('ends at the face of the node found at targetNode', () => {
    const nodeAt = vi.fn(() => ({ x: 290, y: 15, width: 20, height: 20 }))
    const { top } = paint(
      [
        source,
        arrow({ targetPoint: undefined, targetNode: '300.0,25.0' }),
      ],
      { nodeAt },
    )
    expect(nodeAt).toHaveBeenCalledWith(300, 25)
    expect(ops(top, 'lineTo').map((c) => c.args)).toContainEqual([290, 25])
  })

  it('is not drawn when its target node is not found', () => {
    const { top } = paint(
      [source, arrow({ targetPoint: undefined, targetNode: '300.0,25.0' })],
      { nodeAt: () => undefined },
    )
    expect(ops(top, 'stroke')).toHaveLength(0)
  })
})

describe('paintAnnotations: groups and fixtures', () => {
  it('draws a group as nothing of its own and its members as themselves', () => {
    const group = pipe({
      type: `${CLASS}.GroupAnnotation`,
      uuid: UUID_B,
      canvas: 'foreground',
      name: 'Group 1',
      x: '0.0',
      y: '0.0',
      z: '0',
      memberUUIDs: UUID_A,
    })
    const { top } = paint([group, shape({ edgeThickness: '1.0' })])
    expect(ops(top, 'stroke')).toHaveLength(1)
  })

  it('paints every fixture without throwing', () => {
    for (const { name, cx2 } of annotationFixtures()) {
      const strings = annotationsOf(cx2) as string[]
      expect(
        () => paint(strings, { nodeAt: () => undefined }),
        name,
      ).not.toThrow()
    }
  })

  it('puts background annotations on the bottom layer', () => {
    const { top, bottom } = paint([shape({ canvas: 'background' })])
    expect(ops(top, 'stroke')).toHaveLength(0)
    expect(ops(bottom, 'stroke')).toHaveLength(1)
  })
})

// The store, not summary strings, feeds the painter.
describe('paintAnnotations input', () => {
  it('takes typed annotations', () => {
    const { annotations } = readAnnotations([shape()])
    const top = recordingContext()
    paintAnnotations({ top, bottom: recordingContext() }, annotations)
    expect(ops(top, 'stroke')).toHaveLength(1)
    expect(UUID_A).toBe(annotations[0].uuid)
  })
})
