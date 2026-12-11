// @vitest-environment node
import cytoscape, { Core, NodeSingular } from 'cytoscape'
import fs from 'node:fs'
import { describe, expect, it } from 'vitest'

import { getCyNetworkFromCx2 } from '../../../models/CxModel/impl'
import { CyNetwork } from '../../../models/CyNetworkModel'
import VisualStyleFn from '../../../models/VisualStyleModel'
import { VisualEditorProperties } from '../../../models/VisualStyleModel/VisualStyleOptions'
import { createCyElements } from './cyjsFactoryUtil'
import { applyNodeGraphics } from './nodeGraphicsApply'

// The nine custom graphics slots drawn by a real (headless) Cytoscape.js:
// the stylesheet and element data from createCyElements, parsed by
// Cytoscape.js's own style engine.

const GAL = 'test/fixtures/cx2/valid/gal-filtered-chart.valid.cx2'

/** The properties every layer list sets, one entry per layer. */
const LAYER_PROPS = [
  'background-image',
  'background-fit',
  'background-image-crossorigin',
  'background-image-containment',
  'background-image-opacity',
  'background-width',
  'background-height',
  'background-position-x',
  'background-position-y',
  'background-clip',
] as const

const load = (file: string): CyNetwork =>
  getCyNetworkFromCx2('n', JSON.parse(fs.readFileSync(file, 'utf8')))

const editorOf = (cyNetwork: CyNetwork): VisualEditorProperties =>
  cyNetwork.visualStyleOptions!.visualEditorProperties

const draw = (cyNetwork: CyNetwork): Core => {
  const editor = editorOf(cyNetwork)
  const view = VisualStyleFn.applyVisualStyle({
    network: cyNetwork.network,
    networkView: cyNetwork.networkViews[0],
    nodeTable: cyNetwork.nodeTable,
    edgeTable: cyNetwork.edgeTable,
    visualStyle: cyNetwork.visualStyle,
    visualEditorProperties: editor,
  })
  const { nodes, edges, stylesheet } = createCyElements(
    cyNetwork.network.edges,
    view,
    cyNetwork.visualStyle,
    editor,
  )
  const cy = cytoscape({ headless: true, styleEnabled: true })
  cy.style(stylesheet as any)
  cy.add(nodes)
  cy.add(edges)
  return cy
}

/** One entry per layer, as Cytoscape.js parsed the property. */
const layers = (node: NodeSingular, prop: string): string[] =>
  String(node.style(prop)).split(' ')

const decodedImages = (node: NodeSingular): string[] =>
  layers(node, 'background-image').map((url) => decodeURIComponent(url))

/** Slot 6's LineChart, by its `cy_axisColor`. */
const LINE_AXIS = 'stroke="#41ab5d"'

describe('custom graphics rendering (gal-filtered-chart)', () => {
  const cyNetwork = load(GAL)
  const cy = draw(cyNetwork)
  const node = cy.nodes()[0]

  it('draws all nine slots as background-image layers on one node', () => {
    expect(layers(node, 'background-image').length).toBe(9)
  })

  it('gives every layer property one entry per layer', () => {
    const count = layers(node, 'background-image').length
    LAYER_PROPS.forEach((prop) => {
      expect([prop, layers(node, prop).length]).toEqual([prop, count])
    })
  })

  it('draws the LineChart of slot 6 at its NW/SE anchors, outside the node', () => {
    const at = decodedImages(node).findIndex((svg) => svg.includes(LINE_AXIS))
    expect(at).toBeGreaterThanOrEqual(0)
    const width = node.width()
    const height = node.height()
    // ENTITY_ANCHOR NW, GRAPHICS_ANCHOR SE: the chart's lower-right corner
    // is on the node's upper-left corner.
    expect(layers(node, 'background-fit')[at]).toBe('none')
    expect(layers(node, 'background-clip')[at]).toBe('none')
    expect(layers(node, 'background-width')[at]).toBe(`${width}px`)
    expect(layers(node, 'background-height')[at]).toBe(`${height}px`)
    expect(layers(node, 'background-position-x')[at]).toBe(`${-width}px`)
    expect(layers(node, 'background-position-y')[at]).toBe(`${-height}px`)
  })

  it('expands the node bounds to cover overhanging graphics', () => {
    const expansion = parseFloat(String(node.style('bounds-expansion')))
    expect(expansion).toBeGreaterThanOrEqual(node.width())
  })

  it('draws its off-centre Pie and Ring as layers, not as the native pie', () => {
    // Cytoscape.js's default: no pie rule applies
    expect(node.style('pie-1-background-size')).toBe('0%')
    expect(layers(node, 'background-image-containment')).not.toContain('over')
  })
})

describe('node graphics hook over custom graphics layers', () => {
  it('replaces the layers with one centred, node-clipped hook image', () => {
    const cy = draw(load(GAL))
    const node = cy.nodes()[0]
    expect(layers(node, 'background-image').length).toBeGreaterThan(1)

    applyNodeGraphics(cy, {
      [node.id()]: {
        image: 'https://example.com/hook.png',
        fit: 'contain',
        opacity: 1,
        crossOrigin: 'null',
        containment: 'inside',
        hookId: 'hook-1',
      },
    })

    expect(node.style('background-image')).toBe('https://example.com/hook.png')
    expect(node.style('background-width')).toBe('auto')
    expect(node.style('background-height')).toBe('auto')
    expect(node.style('background-position-x')).toBe('50%')
    expect(node.style('background-position-y')).toBe('50%')
    expect(node.style('background-offset-x')).toBe('0px')
    expect(node.style('background-offset-y')).toBe('0px')
    expect(node.style('background-clip')).toBe('node')
  })
})
