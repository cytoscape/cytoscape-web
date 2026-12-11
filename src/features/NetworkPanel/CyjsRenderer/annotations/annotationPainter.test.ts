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

import {
  annotationBounds,
  paintAnnotationLayer,
  paintAnnotations,
} from './annotationPainter'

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
  paintAnnotations({ top, bottom }, readAnnotations(strings).annotations, env)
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

  it('requests the URL a percent-encoded token stands for', () => {
    const img = { naturalWidth: 10, naturalHeight: 10 }
    images.entries.set('https://example.org/a.png?w=200&h=100', {
      state: 'loaded',
      image: img,
    })
    const { top } = paint([
      image({ URL: 'https://example.org/a.png?w%3D200&h%3D100' }),
    ])
    expect(ops(top, 'drawImage')).toHaveLength(1)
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
      [source, arrow({ targetPoint: undefined, targetNode: '300.0,25.0' })],
      { nodeAt },
    )
    expect(nodeAt).toHaveBeenCalledWith(
      300,
      25,
      'b19f58ab-f615-4fc2-b9cf-20915f6e7ba8',
    )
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

// One test per bug the old `cyjsAnnotationRenderer.js` had (bugs 1-15), each
// reproducing the input it mishandled.
describe('paintAnnotations: old renderer bugs 1-15', () => {
  const bounded = (fields: Record<string, string | undefined>): string =>
    pipe({
      type: `${CLASS}.BoundedTextAnnotation`,
      uuid: UUID_C,
      canvas: 'foreground',
      name: 'Bounded',
      x: '10.0',
      y: '20.0',
      z: '0',
      width: '100.0',
      height: '50.0',
      shapeType: 'RECTANGLE',
      text: 'Hello',
      ...fields,
    })

  it('1: BoundedText with no color draws black text, not its fill color', () => {
    const { top } = paint([bounded({ fillColor: '#FF0000' })])
    expect(valueAt(top, 'fillText', 'fillStyle')).toBe('rgba(0,0,0,1)')
  })

  it('2: a missing fontFamily keeps fontSize in a valid font string', () => {
    const { top } = paint([text({ fontFamily: undefined, fontSize: '20' })])
    const font = String(valueAt(top, 'fillText', 'font'))
    expect(font).toMatch(/^20px /)
    expect(font).not.toContain('undefined')
  })

  it('3: edgeThickness 0.0 draws no border', () => {
    const { top } = paint([shape({ edgeThickness: '0.0' })])
    expect(ops(top, 'stroke')).toHaveLength(0)
  })

  it('4: a missing edgeOpacity strokes at full opacity, not NaN', () => {
    const { top } = paint([
      shape({ edgeThickness: '1.0', edgeColor: '#00FF00' }),
    ])
    expect(valueAt(top, 'stroke', 'strokeStyle')).toBe('rgba(0,255,0,1)')
  })

  it('5: PARALLELOGRAM strokes its border', () => {
    const { top } = paint([
      shape({ shapeType: 'PARALLELOGRAM', edgeThickness: '1.0' }),
    ])
    expect(ops(top, 'stroke')).toHaveLength(1)
  })

  it('6: a missing or unknown canvas paints in the foreground', () => {
    for (const canvas of [undefined, 'middle']) {
      const { top, bottom } = paint([shape({ canvas, edgeThickness: '1.0' })])
      expect(ops(top, 'stroke'), String(canvas)).toHaveLength(1)
      expect(ops(bottom, 'stroke'), String(canvas)).toHaveLength(0)
    }
  })

  it('7: two annotations sharing a uuid are each drawn once', () => {
    const { top } = paint([
      shape({ x: '0.0', y: '0.0' }),
      shape({ x: '500.0', y: '0.0' }),
    ])
    const xs = ops(top, 'rect').map((c) => c.args[0])
    expect(xs.sort()).toEqual([0, 500])
  })

  it('8: a value containing = is dropped whole, as Desktop does, not truncated', () => {
    const { top } = paint([text({ text: 'a=b' })])
    expect(ops(top, 'fillText').map((c) => c.args[0])).not.toContain('a')
  })

  it('9: CUSTOM EO fills with the evenodd rule', () => {
    const { top } = paint([
      shape({
        shapeType: 'CUSTOM',
        customShape: 'EO M 0 0 L 10 0 L 10 10 Z',
        fillColor: '#FF0000',
      }),
    ])
    expect(ops(top, 'fill')[0].args).toEqual(['evenodd'])
  })

  it('10: CUSTOM Z closes each subpath', () => {
    const { top } = paint([
      shape({
        shapeType: 'CUSTOM',
        customShape: 'NZ M 0 0 L 10 0 L 10 10 Z M 20 0 L 30 0 L 30 10 Z',
      }),
    ])
    expect(ops(top, 'closePath')).toHaveLength(2)
  })

  it('11: CUSTOM with only negative coordinates scales into the box', () => {
    const { top } = paint([
      shape({
        shapeType: 'CUSTOM',
        x: '0.0',
        y: '0.0',
        width: '100.0',
        height: '100.0',
        customShape: 'NZ M -10 -10 L -5 -10 L -5 -5 Z',
      }),
    ])
    expect(ops(top, 'moveTo')[0].args).toEqual([0, 0])
    expect(ops(top, 'lineTo').map((c) => c.args)).toEqual([
      [100, 0],
      [100, 100],
    ])
  })

  it('12: shapeType is case-insensitive; missing shapeType and size default', () => {
    const lower = paint([shape({ shapeType: 'ellipse' })]).top
    expect(ops(lower, 'ellipse')).toHaveLength(1)
    const bare = paint([
      shape({
        x: '0.0',
        y: '0.0',
        shapeType: undefined,
        width: undefined,
        height: undefined,
      }),
    ]).top
    expect(ops(bare, 'rect')[0].args).toEqual([0, 0, 100, 100])
  })

  it('13: BoundedText at x=0, y=0 draws its text', () => {
    const { top } = paint([bounded({ x: '0.0', y: '0.0' })])
    expect(ops(top, 'fillText').map((c) => c.args[0])).toEqual(['Hello'])
  })

  it('14: an arrow strokes a new path of its own', () => {
    const { top } = paint([
      // Higher z paints first: the shape's stroke precedes the arrow's.
      shape({ x: '0.0', y: '0.0', width: '100.0', height: '50.0', z: '1' }),
      arrow({ targetPoint: '300.0,25.0', z: '0' }),
    ])
    expect(ops(top, 'stroke')).toHaveLength(2)
    const seq = (top.calls as Call[])
      .map((c) => c.op)
      .filter((op) => ['beginPath', 'moveTo', 'lineTo', 'stroke'].includes(op))
    const second = seq.lastIndexOf('stroke')
    expect(seq.slice(second - 3, second + 1)).toEqual([
      'beginPath',
      'moveTo',
      'lineTo',
      'stroke',
    ])
  })

  it('paints a missing z behind z=0, in the order hitTest and the panel use', () => {
    const { top } = paint([
      shape({ uuid: UUID_B, width: '200.0', z: '0' }),
      shape({ uuid: UUID_A, width: '100.0', z: undefined }),
    ])
    // Back to front: the annotation with no z paints first.
    expect(ops(top, 'rect').map((c) => c.args[2])).toEqual([100, 200])
  })

  it('15: an unknown shapeType draws a rectangle without console.warn', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { top } = paint([shape({ shapeType: 'BLOB' })])
      expect(ops(top, 'rect')).toHaveLength(1)
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })
})

/**
 * The context an image export hands the painter: `canvas2svg` has no
 * `ellipse()`, the PDF recorder has no `measureText()`.
 */
const exportContext = (missing: string[]): any => {
  const inner = recordingContext()
  return new Proxy(
    {},
    {
      get: (_, prop: string) =>
        missing.includes(prop) ? undefined : inner[prop],
      set: (_, prop: string, value) => {
        inner[prop] = value
        return true
      },
    },
  )
}

describe('painting onto export contexts', () => {
  const typed = (strings: string[]) => readAnnotations(strings).annotations

  it('traces an ELLIPSE with curves where the context has no ellipse()', () => {
    const ctx = exportContext(['ellipse'])
    paintAnnotationLayer(
      ctx,
      typed([shape({ shapeType: 'ELLIPSE' })]),
      'foreground',
    )
    expect(ops(ctx, 'bezierCurveTo')).toHaveLength(4)
    expect(ops(ctx, 'stroke')).toHaveLength(1)
  })

  it('draws text where the context has no measureText()', () => {
    const ctx = exportContext(['measureText'])
    paintAnnotationLayer(ctx, typed([text({})]), 'foreground')
    expect(ops(ctx, 'fillText').map((c) => c.args[0])).toEqual(['Hello'])
  })

  it('draws the placeholder for an image the export may not read', () => {
    images.entries.set('https://example.org/a.png', {
      state: 'loaded',
      image: { naturalWidth: 2, naturalHeight: 1 },
    })
    const ctx = recordingContext()
    paintAnnotationLayer(
      ctx,
      typed([image({ URL: 'https://example.org/a.png' })]),
      'foreground',
      { exportImage: () => undefined },
    )
    expect(ops(ctx, 'drawImage')).toHaveLength(0)
    expect(ops(ctx, 'fillText')[0].args[0]).toBe('Image unavailable')
  })

  it('draws the image the export substitutes for a loaded one', () => {
    const display = { naturalWidth: 2, naturalHeight: 1 }
    const copy = { naturalWidth: 2, naturalHeight: 1 }
    images.entries.set('https://example.org/b.png', {
      state: 'loaded',
      image: display,
    })
    const ctx = recordingContext()
    paintAnnotationLayer(
      ctx,
      typed([image({ URL: 'https://example.org/b.png' })]),
      'foreground',
      { exportImage: () => copy as unknown as HTMLImageElement },
    )
    expect(ops(ctx, 'drawImage').map((c) => c.args[0])).toEqual([copy])
  })

  it('paints only the annotations of the given canvas', () => {
    const ctx = recordingContext()
    paintAnnotationLayer(
      ctx,
      typed([shape({ canvas: 'background' })]),
      'foreground',
    )
    expect(ops(ctx, 'stroke')).toHaveLength(0)
  })
})

describe('annotationBounds', () => {
  const typed = (strings: string[]) => readAnnotations(strings).annotations

  it('is undefined without a drawn annotation', () => {
    expect(annotationBounds(recordingContext(), [])).toBeUndefined()
  })

  it('covers a rotated shape and half its border', () => {
    const box = annotationBounds(
      recordingContext(),
      typed([
        shape({
          x: '0.0',
          y: '0.0',
          width: '100.0',
          height: '50.0',
          rotation: '90.0',
          edgeThickness: '2.0',
        }),
      ]),
    )!
    expect(box.x).toBeCloseTo(24)
    expect(box.y).toBeCloseTo(-26)
    expect(box.width).toBeCloseTo(52)
    expect(box.height).toBeCloseTo(102)
  })

  it('reaches an arrow target point', () => {
    const box = annotationBounds(
      recordingContext(),
      typed([
        shape({
          x: '0.0',
          y: '0.0',
          width: '10.0',
          height: '10.0',
          edgeThickness: '0',
        }),
        arrow({ targetPoint: '200.0,-40.0', lineThickness: '2.0' }),
      ]),
    )!
    expect(box.x + box.width).toBeGreaterThanOrEqual(200)
    expect(box.y).toBeLessThanOrEqual(-40)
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
