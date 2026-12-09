import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  readAnnotations,
  retargetNodeArrows,
  serializeAnnotations,
} from '../../../../models/AnnotationModel'

const images = vi.hoisted(() => ({
  display: { naturalWidth: 2, naturalHeight: 1 },
  exportable: vi.fn<(image: unknown) => unknown>(),
}))

vi.mock('./annotationImages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./annotationImages')>()),
  requestImage: () => ({ state: 'loaded', image: images.display }),
  exportableImage: images.exportable,
}))

import { createAnnotationLayers } from './annotationLayers'

const IMAGE_ANNOTATION =
  'type=org.cytoscape.view.presentation.annotations.ImageAnnotation|' +
  'uuid=0b0b0b0b-0000-4000-8000-000000000001|canvas=foreground|' +
  'URL=https://example.org/a.png|x=0.0|y=0.0|z=0|width=20.0|height=10.0'

/**
 * The single shape annotation from
 * `test/fixtures/ndex/2496d8c5-5c74-11ec-b3be-0ac135e8bacf.valid.cx2`.
 */
const SHAPE_ANNOTATION =
  'edgeThickness=1.0|canvas=background|fillOpacity=100.0|' +
  'type=org.cytoscape.view.presentation.annotations.ShapeAnnotation|' +
  'uuid=6723bbfb-39e1-49b5-83a3-b31b33426b53|' +
  'customShape=NZ M 0.0 8.0 L 100.0 8.0 L 100.0 80.0 L 0.0 80.0 Z |' +
  'shapeType=CUSTOM|edgeColor=-16777216|edgeOpacity=100.0|name=Round Rectangle|' +
  'x=300.0|width=285.33|y=650.66|z=0|height=50.66'

const ARROW_TO_NODE =
  'type=org.cytoscape.view.presentation.annotations.ArrowAnnotation|' +
  'uuid=4d6f6171-0508-4b6c-9a09-3ee28ad020c2|canvas=foreground|' +
  'sourceAnnotation=6723bbfb-39e1-49b5-83a3-b31b33426b53|' +
  'targetNode=1000.0,1000.0|name=Arrow 1|x=0.0|y=0.0|z=1'

const typed = (strings: string[]) => readAnnotations(strings).annotations

/** A 2D context that records the drawing calls made against it. */
const createRecordingContext = (): any => {
  const calls: { op: string; args: any[] }[] = []
  // A canvas context, not `canvas2svg`'s: no `getSerializedSvg`.
  const target: any = { calls, getSerializedSvg: undefined }
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop]
      return (...args: any[]) => {
        calls.push({ op: String(prop), args })
        return { width: 0 }
      }
    },
    set(t, prop, value) {
      t[prop] = value
      return true
    },
  })
}

/**
 * A Cytoscape stand-in that mimics the parts `createAnnotationLayers` touches:
 * `cyCanvas()` appends a fresh canvas every call (as the real extension does),
 * and `removeAllListeners()` drops every handler (as `renderNetwork` does).
 */
const CONTAINER_WIDTH = 400
const CONTAINER_HEIGHT = 300

interface FakeNode {
  id: string
  x: number
  y: number
}

const createFakeCy = (nodes: FakeNode[] = []): any => {
  const container = document.createElement('div')
  // jsdom does no layout, so the offsets a real container reports are stubbed.
  Object.defineProperty(container, 'offsetWidth', { value: CONTAINER_WIDTH })
  Object.defineProperty(container, 'offsetHeight', { value: CONTAINER_HEIGHT })
  document.body.appendChild(container)
  let handlers: Array<{ event: string; handler: (...a: any[]) => void }> = []

  const nodeView = (n: FakeNode | undefined): any => ({
    nonempty: () => n !== undefined,
    isNode: () => true,
    id: () => n?.id,
    position: () => ({ x: n!.x, y: n!.y }),
    width: () => 20,
    height: () => 20,
  })

  const cy: any = {
    container: () => container,
    nodes: () => nodes.map(nodeView),
    getElementById: (id: string) => nodeView(nodes.find((n) => n.id === id)),
    on(events: string, handler: (...a: any[]) => void) {
      events.split(/\s+/).forEach((event) => handlers.push({ event, handler }))
    },
    off(events: string, handler: (...a: any[]) => void) {
      const targets = events.split(/\s+/)
      handlers = handlers.filter(
        (h) => !(targets.includes(h.event) && h.handler === handler),
      )
    },
    removeAllListeners() {
      handlers = []
    },
    trigger(event: string) {
      handlers
        .filter((h) => h.event === event)
        .forEach(({ handler }) => handler())
    },
    handlerCount: () => handlers.length,
    canvases: () => Array.from(container.querySelectorAll('canvas')),
    cyCanvas(options: any) {
      const canvas = document.createElement('canvas')
      const ctx = createRecordingContext()
      canvas.getContext = (() => ctx) as any
      canvas.setAttribute('style', `z-index:${options.zIndex}`)
      container.appendChild(canvas)
      // The real extension registers this and loses it to removeAllListeners.
      cy.on('resize', () => {})
      return {
        getCanvas: () => canvas,
        clear: () => {},
        resetTransform: () => {},
        setTransform: () => {},
      }
    },
  }
  return cy
}

/** What `renderNetwork` does around the annotation layers on every render. */
const simulateRender = (cy: any, layers: any, annotations: string[]): void => {
  cy.removeAllListeners()
  layers.setAnnotations(typed(annotations))
  layers.setBackgroundColor('#FFFFFF')
  layers.attach()
  layers.redraw()
}

const allCalls = (cy: any): { op: string; args: any[] }[] =>
  cy
    .canvases()
    .flatMap(
      (canvas: HTMLCanvasElement) => (canvas.getContext('2d') as any).calls,
    )

const paintedShapes = (cy: any): number =>
  allCalls(cy).filter(
    (call) => call.op === 'bezierCurveTo' || call.op === 'lineTo',
  ).length

describe('createAnnotationLayers for exports', () => {
  it('reports the box of the drawn annotations', () => {
    const layers = createAnnotationLayers(createFakeCy())
    expect(layers.bounds()).toBeUndefined()
    layers.setAnnotations(typed([SHAPE_ANNOTATION]))
    const box = layers.bounds()!
    expect(box.x).toBeCloseTo(299.5)
    expect(box.y).toBeCloseTo(650.16)
    expect(box.width).toBeCloseTo(286.33)
    expect(box.height).toBeCloseTo(51.66)
  })

  it('paints one canvas onto an export context', () => {
    const layers = createAnnotationLayers(createFakeCy())
    layers.setAnnotations(typed([SHAPE_ANNOTATION]))
    const background = createRecordingContext()
    const foreground = createRecordingContext()
    layers.paintExport(background, 'background')
    layers.paintExport(foreground, 'foreground')
    expect(background.calls.filter((c: any) => c.op === 'stroke')).toHaveLength(
      1,
    )
    expect(foreground.calls).toHaveLength(0)
  })

  const drawn = (ctx: any): unknown[] =>
    ctx.calls
      .filter((c: any) => c.op === 'drawImage')
      .map((c: any) => c.args[0])

  it('draws the readable copy of an image in a PNG or PDF export', () => {
    const copy = { naturalWidth: 2, naturalHeight: 1 }
    images.exportable.mockReset().mockReturnValue(copy)
    const layers = createAnnotationLayers(createFakeCy())
    layers.setAnnotations(typed([IMAGE_ANNOTATION]))
    const ctx = createRecordingContext()
    expect(layers.paintExport(ctx, 'foreground')).toBe(0)
    expect(images.exportable).toHaveBeenCalledWith(images.display)
    expect(drawn(ctx)).toEqual([copy])
  })

  it('counts an image with no readable copy as a placeholder', () => {
    images.exportable.mockReset().mockReturnValue(undefined)
    const layers = createAnnotationLayers(createFakeCy())
    layers.setAnnotations(typed([IMAGE_ANNOTATION]))
    const ctx = createRecordingContext()
    expect(layers.paintExport(ctx, 'foreground')).toBe(1)
    expect(drawn(ctx)).toEqual([])
  })

  // `canvas2svg` copies an image onto a temporary canvas and calls
  // `toDataURL()` on it, which throws for a tainted image. The SVG export
  // must draw the readable copy or a placeholder, as PNG and PDF do.
  const svgContext = (): any => {
    const ctx = createRecordingContext()
    // `canvas2svg` contexts carry this method; no canvas context does.
    ctx.getSerializedSvg = () => '<svg/>'
    return ctx
  }

  it('draws the readable copy of an image in an SVG export', () => {
    const copy = { naturalWidth: 2, naturalHeight: 1 }
    images.exportable.mockReset().mockReturnValue(copy)
    const layers = createAnnotationLayers(createFakeCy())
    layers.setAnnotations(typed([IMAGE_ANNOTATION]))
    const ctx = svgContext()
    expect(layers.paintExport(ctx, 'foreground')).toBe(0)
    expect(images.exportable).toHaveBeenCalledWith(images.display)
    expect(drawn(ctx)).toEqual([copy])
  })

  it('draws a placeholder for a tainted image in an SVG export', () => {
    images.exportable.mockReset().mockReturnValue(undefined)
    const layers = createAnnotationLayers(createFakeCy())
    layers.setAnnotations(typed([IMAGE_ANNOTATION]))
    const ctx = svgContext()
    expect(layers.paintExport(ctx, 'foreground')).toBe(1)
    expect(drawn(ctx)).not.toContain(images.display)
    expect(drawn(ctx)).toEqual([])
  })
})

describe('createAnnotationLayers', () => {
  let cy: any

  beforeEach(() => {
    document.body.innerHTML = ''
    cy = createFakeCy()
  })

  it('creates exactly three canvases', () => {
    createAnnotationLayers(cy)
    expect(cy.canvases()).toHaveLength(3)
  })

  it('keeps three canvases across repeated renders', () => {
    const layers = createAnnotationLayers(cy)
    for (let i = 0; i < 4; i++) {
      simulateRender(cy, layers, [SHAPE_ANNOTATION])
    }
    expect(cy.canvases()).toHaveLength(3)
  })

  it('repaints on render after renderNetwork calls removeAllListeners', () => {
    const layers = createAnnotationLayers(cy)
    simulateRender(cy, layers, [SHAPE_ANNOTATION])

    const before = paintedShapes(cy)
    cy.trigger('render')
    expect(paintedShapes(cy)).toBeGreaterThan(before)
  })

  it('does not accumulate duplicate handlers when attach is called repeatedly', () => {
    const layers = createAnnotationLayers(cy)
    layers.attach()
    const afterFirst = cy.handlerCount()
    layers.attach()
    layers.attach()
    expect(cy.handlerCount()).toBe(afterFirst)
  })

  it('draws the annotations supplied by the latest render only', () => {
    const layers = createAnnotationLayers(cy)
    simulateRender(cy, layers, [SHAPE_ANNOTATION])
    const withAnnotation = paintedShapes(cy)
    expect(withAnnotation).toBeGreaterThan(0)

    simulateRender(cy, layers, [])
    const before = paintedShapes(cy)
    cy.trigger('render')
    expect(paintedShapes(cy)).toBe(before)
  })

  it('sizes the canvases to the container on paint', () => {
    const layers = createAnnotationLayers(cy)
    const pixelRatio = window.devicePixelRatio || 1

    // The extension sized them at creation; a container that grows afterwards
    // without a Cytoscape `resize` event must still be picked up.
    cy.canvases().forEach((canvas: HTMLCanvasElement) => {
      canvas.width = 0
      canvas.height = 0
    })

    layers.redraw()

    cy.canvases().forEach((canvas: HTMLCanvasElement) => {
      expect(canvas.width).toBe(CONTAINER_WIDTH * pixelRatio)
      expect(canvas.height).toBe(CONTAINER_HEIGHT * pixelRatio)
    })
  })

  it('removes its canvases and handlers on dispose', () => {
    const layers = createAnnotationLayers(cy)
    cy.removeAllListeners() // drop the extension's own resize handlers
    layers.attach()
    layers.dispose()
    expect(cy.canvases()).toHaveLength(0)
    expect(cy.handlerCount()).toBe(0)
  })

  it('keeps an arrow on the node it found at targetNode after the node moves', () => {
    const node = { id: 'n1', x: 1000, y: 1000 }
    cy = createFakeCy([node])
    const layers = createAnnotationLayers(cy)
    simulateRender(cy, layers, [SHAPE_ANNOTATION, ARROW_TO_NODE])

    const lineEnd = (): any[] => {
      const lines = allCalls(cy).filter((c) => c.op === 'lineTo')
      return lines[lines.length - 1].args
    }
    // The node's left face: centre x − half its 20-unit width.
    expect(lineEnd()).toEqual([990, 1000])

    node.x = 2000
    cy.trigger('render')
    expect(lineEnd()).toEqual([1990, 1000])
  })

  it('draws an arrow to its bound node when nodes overlap at targetNode', () => {
    // `a` is earlier in `cy.nodes()`, `b` later; both boxes hold the point.
    const a = { id: 'a', x: 1000, y: 1000 }
    const b = { id: 'b', x: 1005, y: 1000 }
    cy = createFakeCy([a, b])
    const bound = vi.fn((uuid: string) =>
      uuid === '4d6f6171-0508-4b6c-9a09-3ee28ad020c2' ? 'a' : undefined,
    )
    const layers = createAnnotationLayers(cy, bound)
    simulateRender(cy, layers, [SHAPE_ANNOTATION, ARROW_TO_NODE])

    const lines = allCalls(cy).filter((c) => c.op === 'lineTo')
    // Node a's left face, not b's (995).
    expect(lines[lines.length - 1].args).toEqual([990, 1000])
  })

  it('falls back to the node at targetNode when the bound node is gone', () => {
    const b = { id: 'b', x: 1005, y: 1000 }
    cy = createFakeCy([b])
    const layers = createAnnotationLayers(cy, () => 'missing')
    simulateRender(cy, layers, [SHAPE_ANNOTATION, ARROW_TO_NODE])

    const lines = allCalls(cy).filter((c) => c.op === 'lineTo')
    expect(lines[lines.length - 1].args).toEqual([995, 1000])
  })

  it('draws a retargeted node arrow on a fresh canvas after reload', () => {
    const moved = { id: 'n1', x: 2000, y: 1000 }
    const initial = readAnnotations([
      SHAPE_ANNOTATION,
      ARROW_TO_NODE,
    ]).annotations
    const retargeted = retargetNodeArrows(
      initial,
      (id) => (id === 'n1' ? { x: moved.x, y: moved.y } : undefined),
      () => 'n1',
    )

    // Fresh Cytoscape instance + fresh layers, simulating a reload.
    const reloadedCy = createFakeCy([moved])
    const reloadedLayers = createAnnotationLayers(reloadedCy)
    simulateRender(reloadedCy, reloadedLayers, serializeAnnotations(retargeted))

    const lines = allCalls(reloadedCy).filter((c) => c.op === 'lineTo')
    expect(lines.length).toBeGreaterThan(0)
    expect(lines[lines.length - 1].args).toEqual([1990, 1000])
  })
})
