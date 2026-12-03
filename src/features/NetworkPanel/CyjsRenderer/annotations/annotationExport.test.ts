// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  type ExportAnnotationSource,
  exportWithAnnotations,
} from './annotationExport'

const ELEMENTS_BOX = { x1: 0, y1: 0, x2: 100, y2: 100, w: 100, h: 100 }

/**
 * A Cytoscape stand-in whose `png()` does what every export path does
 * (`bufferCanvasImage`, `cytoscape-svg`, `cytoscape-pdf-export`): read the
 * box of `cy.mutableElements()`, then call `renderer.drawElements(ctx, eles)`
 * once on a context already transformed to network units.
 */
const createFakeCy = (elementCount = 1): any => {
  const eles: any = {
    length: elementCount,
    boundingBox: () => ({ ...ELEMENTS_BOX }),
  }
  const renderer: any = {
    drawElements(ctx: string[]) {
      ctx.push('network')
    },
  }
  const cy: any = {
    renderer: () => renderer,
    mutableElements: () => eles,
    png() {
      const box = cy.mutableElements().boundingBox()
      const ctx: string[] = []
      cy.renderer().drawElements(ctx, [])
      return { box, ctx }
    },
  }
  return cy
}

const source = (
  box = { x: 300, y: 650, width: 10, height: 20 },
): ExportAnnotationSource => ({
  bounds: () => box,
  paintExport: (ctx: any, canvas) => {
    ctx.push(canvas)
  },
})

describe('exportWithAnnotations', () => {
  it('paints background annotations, the network, then foreground ones', () => {
    const cy = createFakeCy()
    const { ctx } = exportWithAnnotations(cy, source(), () => cy.png())
    expect(ctx).toEqual(['background', 'network', 'foreground'])
  })

  it('widens the full-export box to the annotations', () => {
    const cy = createFakeCy()
    const { box } = exportWithAnnotations(cy, source(), () => cy.png())
    expect(box).toEqual({ x1: 0, y1: 0, x2: 310, y2: 670, w: 310, h: 670 })
  })

  it('uses the annotation box alone for a network without elements', () => {
    const cy = createFakeCy(0)
    const { box } = exportWithAnnotations(cy, source(), () => cy.png())
    expect(box).toEqual({ x1: 300, y1: 650, x2: 310, y2: 670, w: 10, h: 20 })
  })

  it('restores the renderer and the box after the export', () => {
    const cy = createFakeCy()
    exportWithAnnotations(cy, source(), () => cy.png())
    expect(cy.png()).toEqual({ box: ELEMENTS_BOX, ctx: ['network'] })
  })

  it('restores them when the export throws', () => {
    const cy = createFakeCy()
    expect(() =>
      exportWithAnnotations(cy, source(), () => {
        throw new Error('boom')
      }),
    ).toThrow('boom')
    expect(cy.png()).toEqual({ box: ELEMENTS_BOX, ctx: ['network'] })
  })

  it('leaves the export alone without layers', () => {
    const cy = createFakeCy()
    expect(exportWithAnnotations(cy, null, () => cy.png())).toEqual({
      box: ELEMENTS_BOX,
      ctx: ['network'],
    })
  })
})
