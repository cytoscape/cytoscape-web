/**
 * Renders a visual style to a PNG data URL for the style picker's thumbnails.
 *
 * Deliberately goes through the SAME pipeline as the real canvas —
 * applyVisualStyle -> createCyElements —
 * so a thumbnail cannot drift from what the network will actually look like.
 * A hand-drawn SVG swatch would be cheaper and would silently become a lie the
 * first time the renderer changed.
 *
 * The DOM/cytoscape dependency is confined here; the graph a style is drawn on
 * is built from the style by previewSample.ts, which stays pure and
 * unit-testable.
 */
import cytoscape, { Core } from 'cytoscape'

import { IdType } from '../../../../models/IdType'
import { NetworkView } from '../../../../models/ViewModel'
import {
  StyleDependencies,
  VisualStyle,
} from '../../../../models/VisualStyleModel'
import VisualStyleFn from '../../../../models/VisualStyleModel'
import { styleDependenciesKey } from '../../../../models/VisualStyleModel/impl/styleDependenciesImpl'
import { createCyElements } from '../../../NetworkPanel/CyjsRenderer/cyjsFactoryUtil'
import { previewBackgroundColor } from './previewBackground'
import {
  buildStyleSample,
  PreviewLayout,
  PreviewNodeSize,
  previewPositions,
  PreviewSample,
  STYLE_SAMPLE_NODE_IDS,
  toPreviewStyle,
} from './previewSample'

/**
 * The thumbnail's size and zoom. Change any of them freely: the preview graph
 * is laid out from them (previewPositions), and a tile scales the image to fit.
 * Raise `zoom` for larger nodes and labels with shorter edges.
 */
const PREVIEW_LAYOUT: PreviewLayout = {
  width: 470,
  height: 320,
  padding: 20,
  zoom: 2,
}

/**
 * ONE offscreen cytoscape instance for the whole app, reused for every
 * thumbnail in sequence.
 *
 * A grid of 20 tiles each constructing its own instance means 20 canvases and
 * 20 renderer teardowns; the picker would jank on open. Renders are serialized
 * through renderQueue below instead.
 */
let previewCy: Core | undefined
let previewHost: HTMLDivElement | undefined

const getPreviewCy = (): Core => {
  if (previewCy !== undefined) {
    return previewCy
  }
  previewHost = document.createElement('div')
  previewHost.style.position = 'absolute'
  // Off-screen rather than display:none — a zero-size container gives
  // cytoscape no viewport to fit into and cy.png() comes back blank.
  previewHost.style.left = '-10000px'
  previewHost.style.top = '0'
  previewHost.style.width = `${PREVIEW_LAYOUT.width}px`
  previewHost.style.height = `${PREVIEW_LAYOUT.height}px`
  previewHost.setAttribute('aria-hidden', 'true')
  document.body.appendChild(previewHost)

  previewCy = cytoscape({
    container: previewHost,
    // No interaction: this instance is never shown, and the handlers would
    // only cost time.
    userZoomingEnabled: false,
    userPanningEnabled: false,
    boxSelectionEnabled: false,
    autounselectify: true,
  })
  return previewCy
}

/**
 * Serializes renders so concurrent callers cannot interleave on the shared
 * instance — the second caller's cy.add() would otherwise land in the first
 * caller's graph and both thumbnails would be wrong.
 */
let renderQueue: Promise<unknown> = Promise.resolve()

const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
  const result = renderQueue.then(work, work)
  // Swallow rejections on the chain itself so one failed render does not
  // reject every later one; the caller still sees its own rejection.
  renderQueue = result.catch(() => undefined)
  return result
}

/**
 * Thumbnail cache.
 *
 * Keyed by the VisualStyle OBJECT, not by an id or a hash: the store's Immer
 * middleware hands out a fresh object on every mutation, so an edited style is
 * automatically a cache miss and an unedited one is automatically a hit. No
 * hashing of ~100 visual properties, and no chance of a stale thumbnail
 * surviving an edit. Then by the style's dependencies, which change without
 * the VisualStyle changing. The preview graph is built from the style alone,
 * so the two are the whole key.
 */
const cache = new WeakMap<VisualStyle, Map<string, string>>()

/**
 * A node's size as it is drawn; NaN when the style gives no number. With
 * `nodeSizeLocked`, viewToCyData draws the height for both.
 */
const nodeSize = (
  view: NetworkView,
  nodeId: IdType,
  { nodeSizeLocked }: StyleDependencies,
): PreviewNodeSize => {
  const values = view.nodeViews[nodeId]?.values
  const height = Number(values?.get('nodeHeight'))
  return {
    width: nodeSizeLocked ? height : Number(values?.get('nodeWidth')),
    height,
  }
}

/**
 * Build the NetworkView for a sample and place its nodes. applyVisualStyle
 * computes the visual values but knows nothing about layout; the positions
 * depend on the node sizes it computes.
 */
const buildPreviewView = (
  sample: PreviewSample,
  visualStyle: VisualStyle,
  dependencies: StyleDependencies,
): NetworkView => {
  const view = VisualStyleFn.applyVisualStyle({
    network: sample.network,
    nodeTable: sample.nodeTable,
    edgeTable: sample.edgeTable,
    visualStyle,
    dependencies,
  })

  const positions = previewPositions(
    PREVIEW_LAYOUT,
    STYLE_SAMPLE_NODE_IDS.map((id) => nodeSize(view, id, dependencies)),
  )
  Object.entries(positions).forEach(([nodeId, position]) => {
    const nodeView = view.nodeViews[nodeId as IdType]
    if (nodeView !== undefined) {
      nodeView.x = position.x
      nodeView.y = position.y
    }
  })

  return view
}

/**
 * Render `visualStyle` on its preview graph, with the style's `dependencies`,
 * and return a PNG data URL.
 *
 * The style is drawn as {@link toPreviewStyle} copies it: no bypasses, no
 * passthrough mappings, and made-up node labels (see previewSample.ts).
 */
export const renderStylePreview = async (
  visualStyle: VisualStyle,
  dependencies: StyleDependencies,
): Promise<string> => {
  const key = styleDependenciesKey(dependencies)
  const hit = cache.get(visualStyle)?.get(key)
  if (hit !== undefined) {
    return hit
  }

  return await enqueue(async () => {
    // Re-check inside the queue: several tiles can ask for the same style
    // before any of them has rendered.
    const queuedHit = cache.get(visualStyle)?.get(key)
    if (queuedHit !== undefined) {
      return queuedHit
    }

    const cy = getPreviewCy()
    const previewStyle = toPreviewStyle(visualStyle)
    const sample = buildStyleSample(previewStyle)
    const view = buildPreviewView(sample, previewStyle, dependencies)

    const { nodes, edges, stylesheet } = createCyElements(
      sample.network.edges,
      view,
      previewStyle,
      dependencies,
    )
    cy.elements().remove()
    cy.style(stylesheet as any)
    cy.add(nodes)
    cy.add(edges)
    // Fit into the container and export the VIEWPORT, not `full: true`. A full
    // export sizes itself from the element bounding box, which clips a label
    // that overhangs its node — the reason several Cytoscape Desktop thumbnails
    // read as "ource" and "Targe". The positions already fill the image at
    // PREVIEW_LAYOUT.zoom, so fitting zooms out only for nodes too large for it
    // and for labels that overhang.
    cy.fit(undefined, PREVIEW_LAYOUT.padding)

    const dataUrl = cy.png({
      output: 'base64uri',
      maxWidth: PREVIEW_LAYOUT.width,
      maxHeight: PREVIEW_LAYOUT.height,
      bg: previewBackgroundColor(previewStyle),
    })

    const perStyle = cache.get(visualStyle) ?? new Map<string, string>()
    cache.set(visualStyle, perStyle.set(key, dataUrl))
    return dataUrl
  })
}

/** Tear down the shared instance. For tests and hot-reload hygiene. */
export const resetStylePreviewForTesting = (): void => {
  previewCy?.destroy()
  previewCy = undefined
  previewHost?.remove()
  previewHost = undefined
  renderQueue = Promise.resolve()
}
