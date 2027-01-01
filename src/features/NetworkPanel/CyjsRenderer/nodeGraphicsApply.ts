// src/features/NetworkPanel/CyjsRenderer/nodeGraphicsApply.ts
//
// Writes app-supplied node images into Cytoscape.js as ELEMENT-LEVEL STYLE
// BYPASSES (`node.style()`), not as element data.
//
// This is the only place in the repo that calls `ele.style()`, and that is
// deliberate. The rest of the renderer drives every visual property through
// `ele.data()` plus one shared stylesheet, but neither works here:
//
//   1. The `background-image` stylesheet mapper reads the Vizmapper's custom
//      graphics layers (customGraphicsLayers.ts). A hook must work regardless
//      of the user's Vizmapper setup, and must replace those layers rather
//      than join them.
//   2. `applyCyElementData` (cyjsRenderUtil.ts) removes every data key the
//      view model does not give an element, on every style update. A
//      hook-written `data('backgroundImage', …)` would be wiped by the next
//      one.
//
// A bypass avoids both by not participating in either mechanism, and it survives
// a stylesheet swap. Verified in node_modules/cytoscape/dist/cytoscape.cjs.js:
//   - `corefn.style(newSheet)` → `setStyle` → `_Style.fromJson` installs a new
//     Style object and never calls `cleanElements` (:19259-19278).
//   - `cleanElements(eles, true)` is reached only from `styfn.clear` (:19140),
//     which this app never calls, and it preserves bypass props anyway
//     (:16547-16570).
//   - Reapplying a stylesheet value over an existing bypass keeps the bypass and
//     stores the stylesheet value underneath as `bypassed` (:16535-16538) — this
//     is also why the hook wins over a Vizmapper image for free.
//
// It is also what keeps hook images out of CX2: the exporter reads `CyNetwork`
// fields, and this never touches `VisualStyle`, `NetworkView`, or `ele.data()`.

import { Core } from 'cytoscape'

import { logUi } from '../../../debug'
import type { IdType } from '../../../models/IdType'
import type {
  ResolvedNodeGraphics,
  ResolvedNodeGraphicsLayer,
} from '../../../models/StoreModel/NodeGraphicsStoreModel'
import { wrapSvgDataUriForSize } from '../../../models/VisualStyleModel/impl/imageSourceImpl'
import { hasOverflow, layersOf, overflowOf } from './nodeGraphicsResolve'

/**
 * Layout of a hook layer with no overflow: the node's box, centred.
 *
 * Bypassed with the image because the Vizmapper's custom graphics write
 * per-layer lists of these properties (customGraphicsLayers.ts). Without the
 * bypass, the hook image would take layer 0's px size, position and clip.
 */
const BOX_LAYOUT = {
  'background-width': 'auto',
  'background-height': 'auto',
  'background-position-x': '50%',
  'background-position-y': '50%',
  'background-offset-x': 0,
  'background-offset-y': 0,
} as const

/**
 * Space-separated property list for `removeStyle`. Must cover every property
 * `applyNodeGraphics` sets, or clearing a hook would leave a partial bypass.
 */
export const HOOK_STYLE_PROPS = [
  'background-image',
  'background-fit',
  'background-image-opacity',
  'background-image-crossorigin',
  'background-image-containment',
  'background-clip',
  'bounds-expansion',
  ...Object.keys(BOX_LAYOUT),
].join(' ')

/**
 * Distinct background-image URLs one cy instance accepts before new ones are
 * refused.
 *
 * Cytoscape's `getCachedImage` retains one Image per distinct URL with no
 * eviction, freed only by `cy.destroy()`. An app generating a fresh data URI per
 * update would grow that cache without bound. Counted here rather than in
 * useNodeGraphicsSync because SVG wrapping below makes one hook image into a
 * different URL per node size — the URL is the cache key, so it is what counts.
 */
const MAX_DISTINCT_IMAGES = 2000

/** What was last written to one node, and the node box it was written for. */
interface AppliedEntry {
  readonly graphics: ResolvedNodeGraphics
  readonly width: number
  readonly height: number
}

/**
 * Overlay last applied to each cy instance, so the next apply can be a diff.
 *
 * A WeakMap rather than store state: this is a fact about a specific
 * Cytoscape.js instance, it must not survive that instance, and it must not be
 * observable by anything that serializes.
 */
const applied = new WeakMap<Core, Record<IdType, AppliedEntry>>()

/**
 * Distinct URLs handed to each cy instance, mirroring its image cache.
 *
 * Not cleared by `resetNodeGraphics`: removing elements does not empty the
 * renderer's image cache, so what was cached is still cached.
 */
const cachedUrls = new WeakMap<Core, Set<string>>()
const capReported = new WeakSet<Core>()

/**
 * Forget what was applied to `cy`.
 *
 * Call after a full teardown (`cy.remove('*')`), where the elements holding the
 * bypasses are gone. Without this the next apply would diff against a stale
 * overlay and skip nodes it must repaint.
 */
export const resetNodeGraphics = (cy: Core): void => {
  applied.delete(cy)
}

/**
 * True when every URL of a layer stack may be handed to Cytoscape, counting
 * the new ones only when all of them fit.
 *
 * A URL already in the cache always passes: it costs no new Image.
 */
const admitUrls = (cy: Core, candidates: readonly string[]): boolean => {
  let urls = cachedUrls.get(cy)
  if (urls === undefined) {
    urls = new Set<string>()
    cachedUrls.set(cy, urls)
  }
  // All or nothing: a stack is drawn whole or not at all, so check that every
  // new URL fits before counting any of them. Otherwise a refused stack would
  // still use up the room its first images took.
  const fresh = new Set(candidates.filter((url) => !urls.has(url)))
  if (fresh.size === 0) return true
  if (urls.size + fresh.size > MAX_DISTINCT_IMAGES) {
    if (!capReported.has(cy)) {
      capReported.add(cy)
      logUi.warn(
        `[nodeGraphics]: reached ${MAX_DISTINCT_IMAGES} distinct images on this renderer; ` +
          'refusing new ones. Prefer stable URLs over freshly generated data URIs.',
      )
    }
    return false
  }
  fresh.forEach((url) => urls.add(url))
  return true
}

/** The node's padding; absent from the typings, and from test doubles. */
const nodePadding = (node: unknown): number => {
  const fn = (node as { padding?: () => number }).padding
  const p = typeof fn === 'function' ? fn.call(node) : 0
  return Number.isFinite(p) ? p : 0
}

/** The area a layer covers: the node's box, grown by any overflow. */
const layerArea = (
  layer: ResolvedNodeGraphicsLayer,
  width: number,
  height: number,
) => ({
  width: width + overflowOf(layer).left + overflowOf(layer).right,
  height: height + overflowOf(layer).top + overflowOf(layer).bottom,
})

/** SVG data URIs get wrapped to the layer's area; other URLs pass through. */
const resolveImageForLayer = (
  layer: ResolvedNodeGraphicsLayer,
  width: number,
  height: number,
): string => {
  const image = layer.image
  if (!Number.isFinite(width) || !Number.isFinite(height)) return image
  if (width <= 0 || height <= 0) return image
  const area = layerArea(layer, width, height)
  return wrapSvgDataUriForSize(
    image,
    area.width,
    area.height,
    hasOverflow(layer.overflow) ? 'contain' : layer.fit,
  )
}

/**
 * Cytoscape.js background properties for a stack of layers, as per-layer lists.
 *
 * A layer with overflow gets an explicit size (its area) and a position that
 * puts its top left `left`/`top` units outside the node's box. Cytoscape.js
 * measures background positions from the node's box including padding, hence
 * `padding`. The node's bounds grow by the largest overflow, so the part of the
 * image past the node is redrawn and hit-tested, and not culled.
 */
const layerStyle = (
  layers: readonly ResolvedNodeGraphicsLayer[],
  urls: readonly string[],
  width: number,
  height: number,
  padding: number,
) => {
  // One layer writes plain values, exactly as before layers existed.
  const list = <T>(f: (l: ResolvedNodeGraphicsLayer) => T): T | T[] =>
    layers.length === 1 ? f(layers[0]) : layers.map(f)
  const overflowed = (l: ResolvedNodeGraphicsLayer) => hasOverflow(l.overflow)
  const expansion = Math.max(
    0,
    ...layers.flatMap((l) => {
      const o = overflowOf(l)
      return [o.top, o.right, o.bottom, o.left]
    }),
  )
  return {
    'background-image': urls.length === 1 ? urls[0] : [...urls],
    'background-fit': list((l) => (overflowed(l) ? 'none' : l.fit)),
    'background-image-opacity': list((l) => l.opacity),
    'background-image-crossorigin': list((l) => l.crossOrigin),
    'background-image-containment': list((l) => l.containment),
    'background-clip': list((l) => l.clip ?? 'node'),
    'background-width': list((l) =>
      overflowed(l)
        ? `${layerArea(l, width, height).width}px`
        : BOX_LAYOUT['background-width'],
    ),
    'background-height': list((l) =>
      overflowed(l)
        ? `${layerArea(l, width, height).height}px`
        : BOX_LAYOUT['background-height'],
    ),
    'background-position-x': list((l) =>
      overflowed(l)
        ? `${padding - overflowOf(l).left}px`
        : BOX_LAYOUT['background-position-x'],
    ),
    'background-position-y': list((l) =>
      overflowed(l)
        ? `${padding - overflowOf(l).top}px`
        : BOX_LAYOUT['background-position-y'],
    ),
    'background-offset-x': list(() => 0),
    'background-offset-y': list(() => 0),
    'bounds-expansion': expansion,
  }
}

/**
 * Apply `next` as the complete set of hook images for `cy`.
 *
 * Diff-based and idempotent: only nodes whose image was added, changed, or
 * removed are touched, so calling this on every restyle costs nothing when
 * nothing changed. Nodes absent from both the previous and next overlay are
 * never touched at all — this must not disturb Vizmapper-styled nodes.
 *
 * MUST be called after `cy.style(...)`, never before: `node.width()` and
 * `node.height()` feed the SVG size wrapper and only report correct values once
 * the new stylesheet is installed.
 *
 * @param cy - The Cytoscape.js instance
 * @param next - nodeId → image. Omit or pass `{}` to clear every hook image.
 */
export const applyNodeGraphics = (
  cy: Core,
  next: Record<IdType, ResolvedNodeGraphics> = {},
): void => {
  const prev = applied.get(cy) ?? {}

  const touched = new Set<IdType>([...Object.keys(prev), ...Object.keys(next)])
  if (touched.size === 0) return

  const nextApplied: Record<IdType, AppliedEntry> = {}

  cy.startBatch()
  try {
    for (const nodeId of touched) {
      // Scoped per node, not around the loop: one node's malformed value must
      // not cost every later node in `touched` its image. The entry is recorded
      // before the write, so a failing write is not retried forever.
      try {
        const graphics = next[nodeId]

        // A node can disappear between the hook running and this apply.
        const node = cy.getElementById(nodeId)
        if (node.empty()) continue

        if (graphics === undefined) {
          // Dropping the bypass lets the Vizmapper mapper (if any) reassert
          // itself, leaving no residue in the user's saved style.
          node.removeStyle(HOOK_STYLE_PROPS)
          continue
        }

        const width = node.width()
        const height = node.height()

        // ResolvedNodeGraphics instances are immutable, so reference equality is
        // a sound "nothing to do" test — but only for the same node box. An SVG
        // is wrapped to that box, so a node resized by a stylesheet change needs
        // the same graphics rewritten at the new size.
        const before = prev[nodeId]
        if (
          before !== undefined &&
          before.graphics === graphics &&
          before.width === width &&
          before.height === height
        ) {
          nextApplied[nodeId] = before
          continue
        }

        const layers = layersOf(graphics)
        const urls = layers.map((l) => resolveImageForLayer(l, width, height))
        // Recorded before the write, so neither a refused URL nor a throwing
        // write is retried on every restyle for the rest of the session.
        nextApplied[nodeId] = { graphics, width, height }
        if (!admitUrls(cy, urls)) continue

        node.style(layerStyle(layers, urls, width, height, nodePadding(node)))
      } catch (e) {
        logUi.warn(
          `[nodeGraphics]: failed to apply node graphics to ${nodeId}`,
          e,
        )
      }
    }
  } finally {
    // Must run even if something escapes the per-node guard, or the renderer
    // stays batched and stops repainting.
    cy.endBatch()
  }

  applied.set(cy, nextApplied)
}
