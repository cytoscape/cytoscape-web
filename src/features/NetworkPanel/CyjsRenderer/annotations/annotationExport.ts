// Puts network annotations into PNG, SVG and PDF exports, as Desktop's
// exports include them.
//
// All three export paths draw the network the same way: `cy.png()`
// (`bufferCanvasImage`), `cytoscape-svg` and `cytoscape-pdf-export` read the
// box of `cy.mutableElements()`, set the context's transform from it, and call
// `renderer.drawElements(ctx, eles)` once. Wrapping that one call paints the
// background annotations under the network and the foreground ones over it,
// on whatever context the export uses: a canvas, `canvas2svg`, or the PDF
// recorder. Widening that box keeps annotations outside the nodes in a full
// export.

import type { Core } from 'cytoscape'

import type { AnnotationCanvas } from '../../../../models/AnnotationModel'
import { type Message, MessageSeverity } from '../../../../models/MessageModel'
import type { Box } from './annotationPainter'

/** What an image export needs from the annotation layers. */
export interface ExportAnnotationSource {
  /** Network-unit box around every drawn annotation; `undefined` when none. */
  bounds(): Box | undefined
  /**
   * Paints one canvas's annotations onto `ctx`, already in network units.
   * Returns how many loaded images it drew as placeholders because their
   * server blocks cross-origin reads.
   */
  paintExport(ctx: CanvasRenderingContext2D, canvas: AnnotationCanvas): number
}

/** The warning shown after an export that replaced `count` images. */
export const replacedImagesMessage = (count: number): Message => ({
  message:
    (count === 1
      ? '1 annotation image was'
      : `${count.toLocaleString()} annotation images were`) +
    ' exported as a placeholder: the server hosting ' +
    (count === 1 ? 'it' : 'them') +
    ' blocks cross-origin reads.',
  severity: MessageSeverity.WARNING,
})

interface BoundingBox {
  x1: number
  y1: number
  x2: number
  y2: number
  w: number
  h: number
}

type DrawElements = (ctx: CanvasRenderingContext2D, eles: unknown) => void

interface Patchable {
  [key: string]: unknown
}

/** Sets `obj[key]` as an own property; the returned function undoes it. */
const patch = (obj: Patchable, key: string, value: unknown): (() => void) => {
  const had = Object.prototype.hasOwnProperty.call(obj, key)
  const previous = obj[key]
  obj[key] = value
  return () => {
    if (had) {
      obj[key] = previous
    } else {
      delete obj[key]
    }
  }
}

const union = (
  elements: BoundingBox | undefined,
  annotations: Box,
): BoundingBox => {
  const x1 = Math.min(elements?.x1 ?? Infinity, annotations.x)
  const y1 = Math.min(elements?.y1 ?? Infinity, annotations.y)
  const x2 = Math.max(
    elements?.x2 ?? -Infinity,
    annotations.x + annotations.width,
  )
  const y2 = Math.max(
    elements?.y2 ?? -Infinity,
    annotations.y + annotations.height,
  )
  return { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1 }
}

/**
 * Runs `run`, an image export call on `cy`, with the annotations of `source`
 * drawn into it. `run` must reach `drawElements` before it returns: true of
 * `cy.png()` and `cy.svg()`, and of `cy.pdf()`, which records its drawing
 * synchronously before its promise settles.
 *
 * `onImagesReplaced` runs once after `run`, with the number of images drawn
 * as placeholders, when that number is above zero.
 */
export const exportWithAnnotations = <T>(
  cy: Core,
  source: ExportAnnotationSource | null,
  run: () => T,
  onImagesReplaced?: (count: number) => void,
): T => {
  const box = source?.bounds()
  if (source === null || source === undefined || box === undefined) {
    return run()
  }
  // `renderer()` and `mutableElements()` are internal: not in the typings.
  const internal = cy as unknown as {
    renderer(): Patchable & { drawElements: DrawElements }
    mutableElements(): Patchable & {
      length: number
      boundingBox(): BoundingBox
    }
  }
  const renderer = internal.renderer()
  const eles = internal.mutableElements()
  const drawElements = renderer.drawElements
  const frame = union(eles.length > 0 ? eles.boundingBox() : undefined, box)
  let replaced = 0

  const undo = [
    patch(
      renderer,
      'drawElements',
      function (
        this: unknown,
        ctx: CanvasRenderingContext2D,
        zsorted: unknown,
      ) {
        replaced += source.paintExport(ctx, 'background')
        drawElements.call(this, ctx, zsorted)
        replaced += source.paintExport(ctx, 'foreground')
      },
    ),
    patch(eles, 'boundingBox', () => ({ ...frame })),
  ]
  let result: T
  try {
    result = run()
  } finally {
    undo.reverse().forEach((restore) => restore())
  }
  if (replaced > 0) {
    onImagesReplaced?.(replaced)
  }
  return result
}
