// src/features/NetworkPanel/CyjsRenderer/nodeGraphicsResolve.ts
//
// Turns whatever an app's render hook returned into a validated, fully
// defaulted `ResolvedNodeGraphics` — or null.
//
// Everything here is defensive. The input crossed the app boundary, is typed
// only by a contract the app may ignore, and reaches this code from inside the
// render path, where there is no ApiResult channel to report a failure on. So a
// bad value degrades to "no image for this node" and a log line, never a throw.

import { logApp } from '../../../debug'
import {
  describeImageSourceRejection,
  normalizeImageSource,
} from '../../../models/VisualStyleModel/impl/imageSourceImpl'
import {
  MAX_NODE_GRAPHICS_LAYERS,
  type NodeGraphicsClip,
  type NodeGraphicsContainment,
  type NodeGraphicsCrossOrigin,
  type NodeGraphicsFit,
  type NodeGraphicsImage,
  type NodeGraphicsResult,
  type ResolvedNodeGraphics,
  type ResolvedNodeGraphicsLayer,
  type ResolvedNodeGraphicsOverflow,
} from '../../../models/StoreModel/NodeGraphicsStoreModel'

const FITS = new Set<NodeGraphicsFit>(['contain', 'cover', 'none'])
const CROSS_ORIGINS = new Set<NodeGraphicsCrossOrigin>([
  'anonymous',
  'use-credentials',
  'null',
])
const CONTAINMENTS = new Set<NodeGraphicsContainment>(['inside', 'over'])
const CLIPS = new Set<NodeGraphicsClip>(['node', 'none'])

const DEFAULT_FIT: NodeGraphicsFit = 'contain'
// Matches computeNodeCustomGraphics image slots: load from servers without CORS headers at the
// cost of tainting the canvas (which excludes the image from PNG export).
const DEFAULT_CROSS_ORIGIN: NodeGraphicsCrossOrigin = 'null'
// 'inside' matches Vizmapper image slots, so a pie chart on the same node still
// draws on top — consistent with how two Vizmapper slots already behave.
const DEFAULT_CONTAINMENT: NodeGraphicsContainment = 'inside'

const DEFAULT_CLIP: NodeGraphicsClip = 'node'

/**
 * How far past the node an image may reach, in model units. Bounds the
 * damage an app can do to culling and hit-testing with one huge overflow.
 */
export const MAX_OVERFLOW = 1000

/** Shared so the common no-overflow case allocates nothing per node. */
export const NO_OVERFLOW: ResolvedNodeGraphicsOverflow = Object.freeze({
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
})

const side = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(value, MAX_OVERFLOW)
    : 0

const resolveOverflow = (raw: unknown): ResolvedNodeGraphicsOverflow => {
  if (typeof raw === 'number') {
    const v = side(raw)
    return v === 0 ? NO_OVERFLOW : { top: v, right: v, bottom: v, left: v }
  }
  if (raw === null || typeof raw !== 'object') return NO_OVERFLOW
  const o = raw as Record<string, unknown>
  const resolved = {
    top: side(o.top),
    right: side(o.right),
    bottom: side(o.bottom),
    left: side(o.left),
  }
  return resolved.top || resolved.right || resolved.bottom || resolved.left
    ? resolved
    : NO_OVERFLOW
}

export const hasOverflow = (
  o: ResolvedNodeGraphicsOverflow | undefined,
): boolean =>
  o !== undefined && (o.top > 0 || o.right > 0 || o.bottom > 0 || o.left > 0)

/** A layer's overflow, with absent meaning none. */
export const overflowOf = (
  l: ResolvedNodeGraphicsLayer,
): ResolvedNodeGraphicsOverflow => l.overflow ?? NO_OVERFLOW

const clampOpacity = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1
  return Math.min(Math.max(value, 0), 1)
}

/** Validate and default one image. Null when it is unusable. */
const resolveLayer = (raw: unknown): ResolvedNodeGraphicsLayer | null => {
  let img: NodeGraphicsImage
  if (typeof raw === 'string') {
    img = { image: raw }
  } else if (raw !== null && typeof raw === 'object') {
    img = raw as NodeGraphicsImage
  } else {
    logApp.warn(
      `[nodeGraphics]: hook returned ${typeof raw}; expected a string, an object, or null`,
    )
    return null
  }

  const source = normalizeImageSource(img.image)
  if (source.kind !== 'url') {
    // 'empty' is how an app says "nothing here" via a blank string — as routine
    // as returning null, so it stays quiet. The rest are mistakes worth naming.
    if (source.kind === 'rejected' && source.reason !== 'empty') {
      logApp.warn(
        `[nodeGraphics]: ${describeImageSourceRejection(source.reason)}:`,
        source.raw.substring(0, 80),
      )
    } else if (source.kind === 'json') {
      logApp.warn(
        '[nodeGraphics]: hook returned a JSON object string; only images are supported',
      )
    }
    return null
  }

  // Unknown enum values would make Cytoscape.js warn on every restyle, so fall
  // back to the default rather than passing them through.
  const fit = FITS.has(img.fit as NodeGraphicsFit)
    ? (img.fit as NodeGraphicsFit)
    : DEFAULT_FIT
  const crossOrigin = CROSS_ORIGINS.has(
    img.crossOrigin as NodeGraphicsCrossOrigin,
  )
    ? (img.crossOrigin as NodeGraphicsCrossOrigin)
    : DEFAULT_CROSS_ORIGIN
  const containment = CONTAINMENTS.has(
    img.containment as NodeGraphicsContainment,
  )
    ? (img.containment as NodeGraphicsContainment)
    : DEFAULT_CONTAINMENT
  const clip = CLIPS.has(img.clip as NodeGraphicsClip)
    ? (img.clip as NodeGraphicsClip)
    : DEFAULT_CLIP

  const overflow = resolveOverflow(img.overflow)
  // Defaults are left out, so a result that uses neither option resolves
  // exactly as it did before they existed.
  return {
    image: source.url,
    fit,
    opacity: clampOpacity(img.opacity),
    crossOrigin,
    containment,
    ...(clip !== DEFAULT_CLIP ? { clip } : {}),
    ...(overflow !== NO_OVERFLOW ? { overflow } : {}),
  }
}

/**
 * Normalize a hook result. Returns null when the hook declined (`null`) or
 * returned something unusable. An array becomes stacked layers; unusable
 * entries are dropped, and layers past MAX_NODE_GRAPHICS_LAYERS are ignored.
 *
 * @param result - Whatever the hook returned, untrusted
 * @param hookId - Attribution, so removing a hook can drop only its images
 */
export const resolveNodeGraphics = (
  result: NodeGraphicsResult,
  hookId: string,
): ResolvedNodeGraphics | null => {
  if (result === null || result === undefined) return null

  if (!Array.isArray(result)) {
    const layer = resolveLayer(result)
    return layer === null ? null : { ...layer, hookId }
  }

  if (result.length > MAX_NODE_GRAPHICS_LAYERS) {
    logApp.warn(
      `[nodeGraphics]: hook returned ${result.length} layers; only the first ${MAX_NODE_GRAPHICS_LAYERS} are drawn`,
    )
  }
  const resolved = result
    .slice(0, MAX_NODE_GRAPHICS_LAYERS)
    .map(resolveLayer)
    .filter((l): l is ResolvedNodeGraphicsLayer => l !== null)
  if (resolved.length === 0) return null
  // Cytoscape.js draws every 'inside' image before every 'over' image, so an
  // 'inside' layer above an 'over' one would end up below it. Promote the
  // layers above the first 'over' to 'over', keeping first-at-bottom order.
  const firstOver = resolved.findIndex((l) => l.containment === 'over')
  const layers =
    firstOver < 0
      ? resolved
      : resolved.map((l, i) =>
          i > firstOver && l.containment !== 'over'
            ? { ...l, containment: 'over' as const }
            : l,
        )
  const [bottom, ...above] = layers
  return above.length === 0
    ? { ...bottom, hookId }
    : { ...bottom, above, hookId }
}

/** The result's layers, bottom to top. */
export const layersOf = (
  g: ResolvedNodeGraphics,
): readonly ResolvedNodeGraphicsLayer[] =>
  g.above === undefined ? [g] : [g, ...g.above]
