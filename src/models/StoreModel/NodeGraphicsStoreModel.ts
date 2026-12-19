// src/models/StoreModel/NodeGraphicsStoreModel.ts
//
// Types for the node-graphics render hook: a function an external app registers
// that the host calls with each changed node, returning an image to draw as that
// node's Cytoscape.js background-image.
//
// Deliberately separate from the VisualStyle model. Hook output is renderer-only
// and must never be exported to CX2 — see
// docs/design/custom-graphics-image/node-graphics-render-hook.md.

import { IdType } from '../IdType'
import { AttributeName, ValueType } from '../TableModel'
import type { CustomGraphicsPositionType } from '../VisualStyleModel/VisualPropertyValue/CustomGraphicsType'

/** How the image is fitted to the node box. Mirrors Cytoscape.js `background-fit`. */
export type NodeGraphicsFit = 'contain' | 'cover' | 'none'

/**
 * Whether the image draws under or over Cytoscape.js pie/ring charts.
 *
 * Cytoscape's node draw order is: shape → images(inside) → border → pie →
 * stripe → images(over). So `'inside'` (the default, matching Vizmapper image
 * slots) means an active pie chart covers this image. Use `'over'` to own the
 * node face.
 */
export type NodeGraphicsContainment = 'inside' | 'over'

/**
 * How the browser requests the image.
 *
 * `'null'` is a valid Cytoscape.js value meaning "do not set the crossOrigin
 * attribute" — it loads from servers without CORS headers, at the cost of
 * tainting the canvas, which excludes the image from PNG export. Use
 * `'anonymous'` when export fidelity matters more than reach.
 */
export type NodeGraphicsCrossOrigin = 'anonymous' | 'use-credentials' | 'null'

/**
 * Whether the image is clipped to the node's shape (`'node'`, the default) or
 * drawn whole (`'none'`). Mirrors Cytoscape.js `background-clip`.
 */
export type NodeGraphicsClip = 'node' | 'none'

/**
 * Room around the node's box that the image also covers, in model units: a
 * single number for every side, or per side. Used for graphics that reach past
 * the node, such as chart labels.
 */
export type NodeGraphicsOverflow =
  | number
  | {
      readonly top?: number
      readonly right?: number
      readonly bottom?: number
      readonly left?: number
    }

/** An overflow with every side filled in; all zero when there is none. */
export interface ResolvedNodeGraphicsOverflow {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
}

/** What the host tells the hook about the node it is asking about. */
export interface NodeGraphicsRequest {
  readonly networkId: IdType
  readonly nodeId: IdType
  /**
   * Shallow copy of the node's table row. A copy rather than the live row so an
   * app cannot mutate host state; writes to it are ignored.
   */
  readonly attributes: Record<AttributeName, ValueType>
  /** Current node width in model units, when the view model has it. */
  readonly width?: number
  readonly height?: number
  /** The node's border width in model units, when the view model has it. */
  readonly borderWidth?: number
  /**
   * How the style sizes and places the node's custom graphics slots, for apps
   * that draw slot contents themselves. Present on hosts with the
   * `'customGraphicsLayout'` feature.
   */
  readonly customGraphics?: NodeGraphicsCustomGraphicsLayout
}

/** One custom graphics slot's Size and Position at a node. */
export interface NodeGraphicsSlotLayout {
  /** `nodeImageChartSize<n>`, in model units. Used only when not `fitted`. */
  readonly size: number
  /**
   * `nodeImageChartPosition<n>`. As in Desktop, the graphic's offset from
   * the node's center is `-d(GRAPHICS_ANCHOR) * node size + d(ENTITY_ANCHOR) *
   * graphic size + margin`, where `d` maps an anchor to -0.5, 0 or 0.5 on each
   * axis (N is y -0.5, W is x -0.5).
   */
  readonly position: CustomGraphicsPositionType
}

export interface NodeGraphicsCustomGraphicsLayout {
  /**
   * Desktop's "Lock Size to Node": each graphic is the node's size (less the
   * border, on Desktop). When false, each is its slot's `size` square.
   */
  readonly fitted: boolean
  /** The nine slots, in slot order. */
  readonly slots: readonly NodeGraphicsSlotLayout[]
}

/** A hook's full-form answer. */
export interface NodeGraphicsImage {
  /**
   * An `http(s)://` URL, a `data:` URI, or raw `<svg>` markup. `blob:` and
   * `file:` are rejected — blob URLs are dead by the time a style reapplies.
   *
   * Must be the bare URI. Values copied out of another tool's column may carry a
   * namespace prefix — STRING's `stringdb::STRING style` is
   * `string:data:image/png;base64,…` — which reads as an unrecognised scheme and
   * is discarded. Strip the prefix before returning.
   */
  readonly image: string
  /** Default `'contain'`. */
  readonly fit?: NodeGraphicsFit
  /** 0..1. Default 1. */
  readonly opacity?: number
  /**
   * Default `'null'`, which loads from hosts that send no CORS header at the cost
   * of tainting the canvas — Cytoscape then omits the image from PNG export.
   * `'anonymous'` keeps export working but fails outright on such a host, so
   * preflight a new remote source under both modes.
   */
  readonly crossOrigin?: NodeGraphicsCrossOrigin
  /** Default `'inside'`. */
  readonly containment?: NodeGraphicsContainment
  /**
   * Default `'node'`. With `'none'` the image is not clipped to the node's
   * shape, so it can show past a round node's edge, or into `overflow`.
   */
  readonly clip?: NodeGraphicsClip
  /**
   * Default none. With an overflow the image covers the node's box grown by it
   * on each side, rather than the box alone, and `fit` is ignored: the image is
   * scaled to fit inside that area keeping its aspect ratio (centered, like
   * `fit: 'contain'`), so an SVG should use a matching `viewBox`. The node's
   * bounds grow to match, so the overflow is redrawn and not culled. Only
   * visible past the node's edge with `clip: 'none'`.
   */
  readonly overflow?: NodeGraphicsOverflow
  /**
   * Default 0. Where this image goes among every app's images on the node:
   * all hooks' answers are stacked together, sorted by `order` from the
   * bottom, with ties kept in hook registration order (and in array order
   * within one answer). Desktop's custom graphics slot numbers, 1 to 9, are a
   * natural choice, so a slot 1 background stays under a slot 4 chart
   * whichever app loaded first. Hosts with the `'compose'` feature honor it.
   */
  readonly order?: number
}

/** Most layers one hook result, or all hooks' results together, may stack on a node. */
export const MAX_NODE_GRAPHICS_LAYERS = 8

/**
 * What a hook may return. A bare string is shorthand for `{ image }`.
 * `null` or `undefined` means "no image for this node" — the node falls back to
 * its Vizmapper custom graphic, if any. An array stacks several images on the
 * node, first at the bottom, each with its own clip and overflow (at most
 * `MAX_NODE_GRAPHICS_LAYERS`). Cytoscape.js draws 'inside' images before 'over'
 * ones, so layers above the first `containment: 'over'` layer are drawn 'over'
 * too, keeping that order. A stack is drawn whole or not at all.
 */
export type NodeGraphicsResult =
  | string
  | NodeGraphicsImage
  | readonly (string | NodeGraphicsImage)[]
  | null
  | undefined

/**
 * The function an app registers.
 *
 * Synchronous by contract. An app whose image needs async work (a fetch, an
 * offscreen render) should compute and cache it in its own code, then call
 * `nodeGraphics.refresh()` so this hook can return the cached value.
 *
 * Must not throw. A throwing hook yields no image for that node, and repeated
 * throws trip a circuit breaker that stops the host calling it.
 */
export type NodeGraphicsRenderHook = (
  request: NodeGraphicsRequest,
) => NodeGraphicsResult

/** A hook plus the app that owns it. */
export interface RegisteredNodeGraphicsHook {
  readonly hookId: string
  /** `undefined` for anonymous registrations via `window.CyWebApi`. */
  readonly appId?: string
  readonly render: NodeGraphicsRenderHook
}

/**
 * A validated, fully defaulted image ready for the renderer.
 *
 * `image` has passed `normalizeImageSource`, so it is a URL or data URI — never
 * raw markup. Instances are treated as immutable and compared by reference by
 * the apply layer, so never mutate one in place.
 */
export interface ResolvedNodeGraphicsLayer {
  readonly image: string
  readonly fit: NodeGraphicsFit
  readonly opacity: number
  readonly crossOrigin: NodeGraphicsCrossOrigin
  readonly containment: NodeGraphicsContainment
  /** Absent means `'node'`. */
  readonly clip?: NodeGraphicsClip
  /** Absent means none. */
  readonly overflow?: ResolvedNodeGraphicsOverflow
  /** Absent means 0. */
  readonly order?: number
}

/**
 * The bottom layer's fields, plus any layers drawn above it. Kept flat for the
 * one-image case, which is by far the most common.
 */
export interface ResolvedNodeGraphics extends ResolvedNodeGraphicsLayer {
  /** Layers above this one, bottom to top. Absent for a single image. */
  readonly above?: ResolvedNodeGraphicsLayer[]
  /** Hook that produced this, for attribution on hook removal. */
  readonly hookId: string
  /**
   * Every hook whose images are in the stack, when there is more than one
   * (`hookId` is then the first of them). Removing any of them drops the
   * stack; the others are run again and stack without it.
   */
  readonly hookIds?: string[]
}

/** An app's request that the host re-run the hook. */
export interface NodeGraphicsRefreshRequest {
  /** Monotonic; the renderer reacts to changes, not to the value. */
  readonly token: number
  /** Undefined means the whole network. */
  readonly nodeIds?: readonly IdType[]
}

export interface NodeGraphicsState {
  /** Registration order. First non-null result wins. */
  readonly hooks: RegisteredNodeGraphicsHook[]
  /**
   * networkId → nodeId → resolved image.
   *
   * Ephemeral. Never persisted and never read by the CX2 exporter, which is
   * what keeps hook images out of exported files.
   */
  readonly images: Record<IdType, Record<IdType, ResolvedNodeGraphics>>
  readonly refreshRequests: Record<IdType, NodeGraphicsRefreshRequest>
  /**
   * networkId → last token issued. Kept separately from `refreshRequests` and
   * never reset, because deriving the next token from the pending request would
   * restart at 1 after the renderer consumes one — and a request the renderer
   * never saw at a lower value would then not look like a change at all.
   */
  readonly refreshSequence: Record<IdType, number>
}

export interface NodeGraphicsActions {
  /** Register or replace the hook owned by `hook.appId`. */
  readonly setHook: (hook: RegisteredNodeGraphicsHook) => void
  /** Remove an app's hook and every image it produced. */
  readonly removeAllByAppId: (appId: string) => void
  /** Remove the anonymous (`window.CyWebApi`) hook and its images. */
  readonly removeAnonymousHook: () => void
  /** Merge resolved images for a network. */
  readonly setImages: (
    networkId: IdType,
    entries: ReadonlyArray<readonly [IdType, ResolvedNodeGraphics]>,
  ) => void
  /** Drop images for specific nodes, e.g. after they are deleted. */
  readonly clearImages: (networkId: IdType, nodeIds: readonly IdType[]) => void
  /** Drop every image and pending refresh for a network. */
  readonly clearNetwork: (networkId: IdType) => void
  /**
   * Ask the renderer to re-run the hook.
   *
   * Coalesces with a request the renderer has not consumed yet: node ids merge,
   * and a whole-network request (`nodeIds` omitted) absorbs any pending ids.
   */
  readonly requestRefresh: (
    networkId: IdType,
    nodeIds?: readonly IdType[],
  ) => void
  /**
   * Renderer-only: acknowledge a refresh request once its nodes are queued.
   *
   * Ignored unless `token` still matches the stored request, so a refresh that
   * landed after the renderer read the request survives. Without this ack the
   * merge in `requestRefresh` would accumulate node ids for the network's whole
   * lifetime.
   */
  readonly consumeRefresh: (networkId: IdType, token: number) => void
}

export type NodeGraphicsStoreModel = NodeGraphicsState & NodeGraphicsActions
