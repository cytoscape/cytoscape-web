/**
 * networkFit.ts
 *
 * Every fit of the network view goes through this module. The fit target is
 * the union of the node extent and the annotation bounds (`fitTarget` in
 * viewportRecovery.ts), as Cytoscape Desktop's fit includes annotations
 * (CyAnnotator.java:147-171). A network without annotations fits exactly as
 * `cy.fit(cy.nodes(), FIT_PADDING)` or the node-position fit alone would.
 * Every fit leaves FIT_PADDING pixels between the target and the canvas edge.
 *
 * Two fit styles:
 * - `fitNetwork`: the nodes with their sizes and labels, measured by
 *   Cytoscape.js. Edges are not measured: computing every curve was most of
 *   the load of a network of many parallel edges.
 * - `fitToPositions` / `fitToNodePositions`: node coordinates only, so no
 *   element is measured. A framed load uses it, and so does the view-model
 *   sync (`fitAfterPositionSync`) for a large network or a graph moved out
 *   of frame.
 *
 * Annotations are passed as a function (`AnnotationExtent`), so a fit redone
 * once a hidden canvas gets its size (useCenterAnchoredResize) reads them
 * again and frames the same target.
 *
 * `networkFit.test.ts` fails when a raw `cy.fit(` or `cy.viewport({ zoom`
 * appears elsewhere under src/features/NetworkPanel.
 */
import type { Core, ElementDefinition } from 'cytoscape'

import type { Box } from './annotations/annotationPainter'
import { FRAMED_LOAD_MIN_ELEMENTS } from './framedLoad'
import { recordFit } from './useCenterAnchoredResize'
import {
  type Extent,
  fitTarget,
  isGraphVisible,
  nodeMargin,
  type Point,
  positionExtent,
} from './viewportRecovery'
import { traceAsFit } from './viewportTrace'

/** Pixels between the fit target and the canvas edge, for every fit. */
export const FIT_PADDING = 30

/**
 * Reads the model-coordinate box around the network's drawn annotations;
 * `undefined` when there are none.
 */
export type AnnotationExtent = () => Box | undefined

/** For a view without annotations. */
export const NO_ANNOTATIONS: AnnotationExtent = () => undefined

/**
 * Sets the viewport so `extent` fits the canvas with `padding` pixels to
 * spare. Returns false, leaving the viewport alone, for an extent of no size,
 * no canvas, or a canvas smaller than the padding.
 */
const fitExtent = (cy: Core, extent: Extent, padding: number): boolean => {
  const { x1: minX, y1: minY, x2: maxX, y2: maxY } = extent
  // Every node at one point, and no annotation
  if (!(maxX > minX || maxY > minY)) {
    return false
  }
  const width = cy.width()
  const height = cy.height()
  const fitted = Math.min(
    (width - 2 * padding) / (maxX - minX),
    (height - 2 * padding) / (maxY - minY),
    cy.maxZoom(),
  )
  if (!(Number.isFinite(fitted) && fitted > 0)) {
    return false
  }
  const zoom = Math.max(fitted, cy.minZoom())
  traceAsFit(cy, () =>
    cy.viewport({
      zoom,
      pan: {
        x: width / 2 - (zoom * (minX + maxX)) / 2,
        y: height / 2 - (zoom * (minY + maxY)) / 2,
      },
    }),
  )
  return true
}

/**
 * Fits the nodes, with their sizes and labels, and the annotations, with
 * FIT_PADDING pixels to spare: edges are not measured, so the padding keeps
 * self-loops and edge labels at the outermost nodes in frame. Without
 * annotations this is `cy.fit(cy.nodes(), FIT_PADDING)`, whose wrapper in
 * useCenterAnchoredResize records the redo for a hidden canvas; with them the
 * redo is recorded here.
 */
export const fitNetwork = (
  cy: Core,
  annotations: AnnotationExtent = NO_ANNOTATIONS,
): void => {
  const box = annotations()
  if (box === undefined) {
    cy.fit(cy.nodes(), FIT_PADDING)
    return
  }
  const nodes = cy.nodes()
  const target = fitTarget(nodes.nonempty() ? nodes.boundingBox() : null, box)
  if (target !== null) {
    fitExtent(cy, target, FIT_PADDING)
  }
  recordFit(cy, () => fitNetwork(cy, annotations))
}

/**
 * Sets the viewport so every node position in `nodes`, and the annotations,
 * fit the canvas, with `padding` pixels to spare. Node sizes and labels are
 * not counted, so no element has to be measured.
 *
 * On a canvas below MIN_FIT_SIZE (a tab loaded in the background, 24 px wide
 * or 0 x 0) the fit is redone from the same positions on the first resize to a
 * laid-out size, unless the camera moved since (recordFit), and this returns
 * true. Returns false, leaving the viewport alone, when the target has no
 * extent (one node, or all at one point, and no annotation) or a laid-out
 * canvas is smaller than the padding.
 */
export const fitToNodePositions = (
  cy: Core,
  nodes: readonly ElementDefinition[],
  padding: number = FIT_PADDING,
  annotations: AnnotationExtent = NO_ANNOTATIONS,
): boolean =>
  fitToPositions(
    cy,
    nodes.map((node) => node.position ?? { x: 0, y: 0 }),
    padding,
    annotations,
  )

/**
 * `fitToNodePositions` for bare positions, such as a view model's nodeViews.
 * Non-finite positions are skipped.
 */
export const fitToPositions = (
  cy: Core,
  positions: Iterable<Point>,
  padding: number = FIT_PADDING,
  annotations: AnnotationExtent = NO_ANNOTATIONS,
): boolean => {
  // Kept for the redo: the iterable may be single-use
  const points = Array.from(positions)
  const target = fitTarget(positionExtent(points), annotations())
  if (target === null) {
    return false
  }
  const applied = fitExtent(cy, target, padding)
  // An extent of no size is never redone: the canvas size does not change it
  if (!(target.x2 > target.x1 || target.y2 > target.y1)) {
    return false
  }
  const deferred = recordFit(cy, () => {
    fitToPositions(cy, points, padding, annotations)
  })
  return applied || deferred
}

/**
 * True when every position is strictly inside the canvas. Nodes stacked on the
 * canvas corner (no position given) are not, nor is anything on a hidden
 * canvas.
 */
const areInFrame = (cy: Core, positions: readonly Point[]): boolean => {
  const { x1, y1, x2, y2 } = cy.extent()
  return positions.every(({ x, y }) => x > x1 && x < x2 && y > y1 && y < y2)
}

/**
 * The fit after the view model's node positions reach the canvas.
 * Returns true when it fitted.
 *
 * - No saved viewport (a first open, before the debounced viewport save):
 *   fits as the render did, `fitNetwork` with sizes and labels. A network
 *   large enough for a framed load fits its positions instead: measuring every
 *   element after a restyle cost about 6 s per edit at 18k nodes.
 * - No saved viewport on a network opened empty: the camera is kept while every
 *   node is in frame. Fitting the first node created would zoom it to fill the
 *   canvas (#1102).
 * - A saved viewport is kept, unless new positions moved the whole graph out
 *   of frame. That recovery fits the positions, measuring nothing.
 *
 * A view showing only annotations, or only part of a node's body or label,
 * counts as visible. A lone node has no position extent: it is fitted with
 * its size.
 */
export const fitAfterPositionSync = (
  cy: Core,
  positions: readonly Point[],
  {
    hasSavedViewport,
    moved,
    openedEmpty = false,
  }: { hasSavedViewport: boolean; moved: boolean; openedEmpty?: boolean },
  annotations: AnnotationExtent = NO_ANNOTATIONS,
): boolean => {
  if (!hasSavedViewport && openedEmpty && areInFrame(cy, positions)) {
    return false
  }
  if (!hasSavedViewport && cy.elements().length <= FRAMED_LOAD_MIN_ELEMENTS) {
    fitNetwork(cy, annotations)
    return true
  }
  if (
    hasSavedViewport &&
    !(moved && !isGraphVisible(cy, positions, annotations(), nodeMargin(cy)))
  ) {
    return false
  }
  // On a canvas not laid out yet (a hidden tab) the position fit is redone
  // once it is.
  if (!fitToPositions(cy, positions, FIT_PADDING, annotations)) {
    fitNetwork(cy, annotations)
  }
  return true
}
