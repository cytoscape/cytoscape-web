import type { Core, NodeSingular } from 'cytoscape'

import type {
  Annotation,
  AnnotationCanvas,
} from '../../../../models/AnnotationModel'
import { exportableImage } from './annotationImages'
import {
  annotationBounds,
  annotationBoxes,
  type Box,
  paintAnnotationLayer,
  paintAnnotations,
} from './annotationPainter'

/** The `cytoscape-canvas` layer API this module uses. */
interface CyCanvasLayer {
  getCanvas(): HTMLCanvasElement
  clear(ctx: CanvasRenderingContext2D): void
  resetTransform(ctx: CanvasRenderingContext2D): void
  setTransform(ctx: CanvasRenderingContext2D): void
}

type CyWithCanvas = Core & {
  cyCanvas(options: { zIndex: number }): CyCanvasLayer
}

/**
 * The id of the node an arrow is bound to (`AnnotationStore.arrowNodes`), by
 * lower-cased arrow uuid; `undefined` when the arrow has no binding.
 */
export type BoundNode = (arrowUuid: string) => string | undefined

export interface AnnotationLayers {
  /** (Re-)register the redraw handlers. Idempotent. */
  attach(): void
  /** Replace the annotations drawn from the next paint on. */
  setAnnotations(annotations: readonly Annotation[]): void
  /** Color of the bottom-most canvas; `undefined` leaves it transparent. */
  setBackgroundColor(color: string | undefined): void
  /** The annotations painted now (a drag preview while one runs). */
  annotations(): readonly Annotation[]
  /** Unrotated bounds of each painted annotation, by lower-cased uuid. */
  boxes(): ReadonlyMap<string, Box>
  /** Runs after every paint; the editing overlay redraws from it. */
  setAfterPaint(callback: (() => void) | undefined): void
  /** Paint now, rather than waiting for the next `render` event. */
  redraw(): void
  /** Network-unit box around the drawn annotations; `undefined` when none. */
  bounds(): Box | undefined
  /**
   * Paints one canvas's annotations onto an export context already in network
   * units. An image with no readable copy draws as a placeholder (see
   * `exportableImage`); returns how many did. This holds for PNG, PDF and SVG.
   */
  paintExport(ctx: CanvasRenderingContext2D, canvas: AnnotationCanvas): number
  /** Drop the handlers and remove the canvases from the container. */
  dispose(): void
}

const nodeBox = (node: NodeSingular): Box => {
  const { x, y } = node.position()
  const width = node.width()
  const height = node.height()
  return { x: x - width / 2, y: y - height / 2, width, height }
}

const contains = (b: Box, x: number, y: number): boolean =>
  x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height

/**
 * Owns the three annotation canvases of one Cytoscape instance.
 *
 * `cyCanvas()` appends a new `<canvas>` on every call and never reuses one, so
 * creating layers per render left one frozen canvas set behind per render
 * (issue #675). The layers are created once here; each render swaps the
 * annotation data and repaints the same canvases.
 *
 * `renderNetwork` calls `cy.removeAllListeners()`, which drops both the redraw
 * handler and the `resize` handler the extension registers for its canvas.
 * `attach()` re-registers both and is idempotent, so callers run it after every
 * render.
 */
export const createAnnotationLayers = (
  cy: CyWithCanvas,
  boundNode: BoundNode = () => undefined,
): AnnotationLayers => {
  const backgroundLayer = cy.cyCanvas({ zIndex: -2 })
  const bottomLayer = cy.cyCanvas({ zIndex: -1 })
  const topLayer = cy.cyCanvas({ zIndex: 1 })

  const backgroundCanvas = backgroundLayer.getCanvas()
  const bottomCanvas = bottomLayer.getCanvas()
  const topCanvas = topLayer.getCanvas()
  const canvases = [backgroundCanvas, bottomCanvas, topCanvas]
  const backgroundCtx = backgroundCanvas.getContext(
    '2d',
  ) as CanvasRenderingContext2D
  const bottomCtx = bottomCanvas.getContext('2d') as CanvasRenderingContext2D
  const topCtx = topCanvas.getContext('2d') as CanvasRenderingContext2D

  let annotations: readonly Annotation[] = []
  let backgroundColor: string | undefined
  let disposed = false
  let afterPaint: (() => void) | undefined
  // Measured on demand and dropped on every paint: an arrow to a node moves
  // with the node.
  let boxCache: Map<string, Box> | undefined

  // Arrow `targetNode` holds the node's centre at save time. The node bound to
  // the arrow wins: where nodes overlap, the scan below can find a different
  // one than the user picked. Without a binding, find the node at that point,
  // as Desktop does on load, and remember it so the arrow follows the node.
  const nodeAtPoint = new Map<string, string>()
  const nodeAt = (x: number, y: number, arrowUuid: string): Box | undefined => {
    const bound = boundNode(arrowUuid.toLowerCase())
    if (bound !== undefined) {
      const node = cy.getElementById(bound)
      if (node.nonempty() && node.isNode()) {
        return nodeBox(node)
      }
    }
    const key = `${x},${y}`
    const known = nodeAtPoint.get(key)
    if (known !== undefined) {
      const node = cy.getElementById(known)
      if (node.nonempty() && node.isNode()) {
        return nodeBox(node)
      }
      nodeAtPoint.delete(key)
    }
    // The last node whose box holds the point, as Desktop's picker returns.
    const nodes = cy.nodes()
    for (let i = nodes.length - 1; i >= 0; i--) {
      const box = nodeBox(nodes[i])
      if (contains(box, x, y)) {
        nodeAtPoint.set(key, nodes[i].id())
        return box
      }
    }
    return undefined
  }

  // Match the canvases to the container. The extension does this on `resize`
  // and loses the handler to `removeAllListeners`, and Cytoscape does not emit
  // `resize` for every layout change that moves the container, so this runs on
  // every paint instead. Assigning `width` clears a canvas, hence the guard.
  const syncSize = (): void => {
    const container = cy.container()
    if (container === null || container === undefined) {
      return
    }
    const pixelRatio = window.devicePixelRatio || 1
    const width = container.offsetWidth
    const height = container.offsetHeight
    canvases.forEach((canvas) => {
      if (
        canvas.width === width * pixelRatio &&
        canvas.height === height * pixelRatio
      ) {
        return
      }
      canvas.width = width * pixelRatio
      canvas.height = height * pixelRatio
      canvas.style.width = width + 'px'
      canvas.style.height = height + 'px'
    })
  }

  const paint = (): void => {
    if (disposed) {
      return
    }
    syncSize()
    if (backgroundColor === undefined) {
      backgroundCtx.clearRect(
        0,
        0,
        backgroundCanvas.width,
        backgroundCanvas.height,
      )
    } else {
      backgroundCtx.fillStyle = backgroundColor
      backgroundCtx.fillRect(
        0,
        0,
        backgroundCanvas.width,
        backgroundCanvas.height,
      )
    }
    for (const [layer, ctx] of [
      [bottomLayer, bottomCtx],
      [topLayer, topCtx],
    ] as const) {
      layer.resetTransform(ctx)
      layer.clear(ctx)
      layer.setTransform(ctx)
    }
    paintAnnotations({ top: topCtx, bottom: bottomCtx }, annotations, {
      nodeAt,
      onImageSettled: paint,
    })
    boxCache = undefined
    afterPaint?.()
  }

  const off = (): void => {
    cy.off('render cyCanvas.resize resize', paint)
  }

  return {
    attach() {
      off()
      cy.on('render cyCanvas.resize resize', paint)
    },
    setAnnotations(next) {
      annotations = next
      boxCache = undefined
    },
    annotations() {
      return annotations
    },
    boxes() {
      boxCache ??= annotationBoxes(topCtx, annotations, {
        nodeAt,
        onImageSettled: paint,
      })
      return boxCache
    },
    setAfterPaint(callback) {
      afterPaint = callback
    },
    setBackgroundColor(color) {
      backgroundColor = color
    },
    redraw() {
      paint()
    },
    bounds() {
      return annotationBounds(topCtx, annotations, { nodeAt })
    },
    paintExport(ctx, canvas) {
      // Every export context reads pixels: `canvas2svg` copies an image onto
      // a temporary canvas and embeds it with `toDataURL()`, which throws on
      // a tainted image. So all three exports draw the readable copy.
      let replaced = 0
      paintAnnotationLayer(ctx, annotations, canvas, {
        nodeAt,
        exportImage: (image) => {
          const usable = exportableImage(image)
          if (usable === undefined) {
            replaced++
          }
          return usable
        },
      })
      return replaced
    },
    dispose() {
      disposed = true
      off()
      canvases.forEach((canvas) => canvas.remove())
    },
  }
}
