// Geometry of editing annotations on the canvas: hit test, selection handles,
// and the field updates a move, resize or rotate writes. Pure: boxes come
// from the painter (`annotationBoxes`), which measures text, and every
// coordinate is in network units. Behaviour follows Cytoscape Desktop.

import {
  type Annotation,
  AnnotationType,
  type AnnotationUpdate,
  groupParents,
  paintOrder,
} from '../../../../models/AnnotationModel'
import { arrowLineWidth, type Box } from './annotationPainter'

export interface Point {
  readonly x: number
  readonly y: number
}

/** Unrotated bounds per annotation, keyed by lower-cased uuid. */
export type Boxes = ReadonlyMap<string, Box>

/** The eight resize handles, by compass direction. */
export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export const HANDLES: readonly Handle[] = [
  'nw',
  'n',
  'ne',
  'e',
  'se',
  's',
  'sw',
  'w',
]

/** Handle side in screen pixels (Desktop: 8×8). */
export const HANDLE_SIZE = 8

const key = (uuid: string): string => uuid.toLowerCase()

const indexByUuid = (list: readonly Annotation[]): Map<string, Annotation> => {
  const byUuid = new Map<string, Annotation>()
  for (const a of list) {
    if (!byUuid.has(key(a.uuid))) {
      byUuid.set(key(a.uuid), a)
    }
  }
  return byUuid
}

const num = (a: Annotation, field: string, fallback: number): number => {
  const value = a.fields[field]
  const n = typeof value === 'number' ? value : Number(value)
  return value === undefined || value === '' || !Number.isFinite(n)
    ? fallback
    : n
}

/** The group holding each annotation, keyed by lower-cased uuid. */
const parentsOf = groupParents

/** The outermost group holding `a`, or `a` itself. */
const topLevelOf = (
  parents: ReadonlyMap<string, Annotation>,
  a: Annotation,
): Annotation => {
  let current = a
  const seen = new Set<string>([key(a.uuid)])
  for (;;) {
    const parent = parents.get(key(current.uuid))
    if (parent === undefined || seen.has(key(parent.uuid))) {
      return current
    }
    seen.add(key(parent.uuid))
    current = parent
  }
}

/** Whether the point lies in the box, edges included. */
export const contains = (b: Box, p: Point): boolean =>
  p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height

/** `b` grown by `pad` on every side. */
const padded = (b: Box, pad: number): Box => ({
  x: b.x - pad,
  y: b.y - pad,
  width: b.width + 2 * pad,
  height: b.height + 2 * pad,
})

/**
 * Screen pixels beyond its stroke at which a click still hits an arrow. An
 * arrow's box spans its two ends, so a horizontal or vertical one has no
 * height or width.
 */
export const ARROW_HIT_REACH = 4

/**
 * The box a click must land in to hit `a`: an arrow's box grows by half its
 * stroke plus `arrowReach` network units.
 */
const hitBox = (a: Annotation, box: Box, arrowReach: number): Box =>
  a.type === AnnotationType.Arrow
    ? padded(box, arrowLineWidth(a) / 2 + arrowReach)
    : box

/**
 * The uuid to select for a click at `p`: the front-most annotation whose
 * unrotated box holds the point, foreground before background, raised to its
 * top-level group (Desktop selects the group of a grouped member).
 *
 * `elementAt` reports a node, edge or label under the point. One there hides
 * the background annotations: Desktop ranks nodes and edges above them
 * for clicks.
 *
 * With `backgroundAmong`, a background annotation is hit only when the uuid
 * it selects is in that list. The editor passes the selection: a press on an
 * unselected background annotation goes to Cytoscape, so a drag over a large
 * background box still pans.
 *
 * An arrow is hit within half its stroke plus `arrowReach` network units of
 * its box; callers pass `ARROW_HIT_REACH / zoom`.
 */
export const hitTest = (
  list: readonly Annotation[],
  boxes: Boxes,
  p: Point,
  elementAt: (p: Point) => boolean = () => false,
  backgroundAmong?: readonly string[],
  arrowReach = 0,
): string | undefined => {
  const parents = parentsOf(list)
  const allowed =
    backgroundAmong === undefined
      ? undefined
      : new Set(backgroundAmong.map(key))
  for (const canvas of ['foreground', 'background'] as const) {
    if (canvas === 'background' && elementAt(p)) {
      return undefined
    }
    // paintOrder is back to front; the front-most wins.
    const order = paintOrder(list, canvas).reverse()
    for (const index of order) {
      const a = list[index]
      if (
        a.type === AnnotationType.Group ||
        a.type === AnnotationType.Unknown
      ) {
        continue
      }
      const box = boxes.get(key(a.uuid))
      if (box === undefined || !contains(hitBox(a, box, arrowReach), p)) {
        continue
      }
      const { uuid } = topLevelOf(parents, a)
      if (
        canvas === 'foreground' ||
        allowed === undefined ||
        allowed.has(key(uuid))
      ) {
        return uuid
      }
    }
  }
  return undefined
}

/**
 * The front-most annotation an arrow can start or end on at `p`: foreground
 * before background, not raised to its group. Groups, arrows and unknown
 * types are passed over (Desktop `AddAnnotationTask.java:88-90`), and so is
 * `exclude` (the arrow's own source).
 */
export const arrowAnchorAt = (
  list: readonly Annotation[],
  boxes: Boxes,
  p: Point,
  exclude?: string,
): string | undefined => {
  for (const canvas of ['foreground', 'background'] as const) {
    const order = paintOrder(list, canvas).reverse()
    for (const index of order) {
      const a = list[index]
      if (
        a.type === AnnotationType.Group ||
        a.type === AnnotationType.Arrow ||
        a.type === AnnotationType.Unknown ||
        (exclude !== undefined && key(a.uuid) === key(exclude))
      ) {
        continue
      }
      const box = boxes.get(key(a.uuid))
      if (box !== undefined && contains(box, p)) {
        return a.uuid
      }
    }
  }
  return undefined
}

/** What a left press at `p` acts on, in priority order. */
export type PressTarget =
  | { readonly kind: 'rotate'; readonly union: Box }
  | { readonly kind: 'handle'; readonly handle: Handle; readonly union: Box }
  | { readonly kind: 'annotation'; readonly uuid: string }
  | undefined

/** Gap between the selection's top edge and the rotate handle, screen pixels. */
export const ROTATE_HANDLE_OFFSET = 24

/** Radius of the rotate handle, screen pixels. */
export const ROTATE_HANDLE_RADIUS = 6

/**
 * Whether the selection gets a rotate handle: one annotation or group, not an
 * arrow (an arrow is recomputed from its ends) or an unknown type.
 */
export const canRotate = (
  list: readonly Annotation[],
  selected: readonly string[],
): boolean => {
  if (selected.length !== 1) {
    return false
  }
  const a = indexByUuid(list).get(key(selected[0]))
  return a !== undefined && movable(a)
}

/** Centre of the rotate handle of the union box `b`, in the units of `b`. */
export const rotateHandlePoint = (b: Box, zoom: number): Point => ({
  x: b.x + b.width / 2,
  y: b.y - ROTATE_HANDLE_OFFSET / zoom,
})

/**
 * The target of a left press: the rotate handle of a single selection, a
 * resize handle of the selection, then an annotation (`hitTest`). A handle is
 * hit within its drawn shape, sized in screen pixels at `zoom`. Inside a
 * selected annotation, a press off the drawn handles moves it, so a small
 * Text box stays movable. `selectedBackgroundOnly` limits background hits to
 * the selection (see `hitTest`).
 */
export const pressTarget = (
  list: readonly Annotation[],
  boxes: Boxes,
  selected: readonly string[],
  p: Point,
  zoom: number,
  elementAt?: (p: Point) => boolean,
  selectedBackgroundOnly = false,
): PressTarget => {
  const union = unionBox(boxes, selected)
  if (union !== undefined) {
    if (canRotate(list, selected)) {
      const at = rotateHandlePoint(union, zoom)
      const reach = ROTATE_HANDLE_RADIUS / zoom
      if (Math.abs(at.x - p.x) <= reach && Math.abs(at.y - p.y) <= reach) {
        return { kind: 'rotate', union }
      }
    }
    const handle = handleAt(union, p, HANDLE_SIZE / 2 / zoom)
    if (handle !== undefined) {
      return { kind: 'handle', handle, union }
    }
  }
  const uuid = hitTest(
    list,
    boxes,
    p,
    elementAt,
    selectedBackgroundOnly ? selected : undefined,
    ARROW_HIT_REACH / zoom,
  )
  return uuid === undefined ? undefined : { kind: 'annotation', uuid }
}

/**
 * Top-level annotations whose box lies fully inside `rect` (Desktop's rubber
 * band, `NetworkPicker.java:739-748`).
 */
export const insideRect = (
  list: readonly Annotation[],
  boxes: Boxes,
  rect: Box,
): string[] => {
  const parents = parentsOf(list)
  return list
    .filter((a) => a.type !== AnnotationType.Unknown)
    .filter((a) => topLevelOf(parents, a) === a)
    .filter((a) => {
      const b = boxes.get(key(a.uuid))
      return (
        b !== undefined &&
        b.x >= rect.x &&
        b.y >= rect.y &&
        b.x + b.width <= rect.x + rect.width &&
        b.y + b.height <= rect.y + rect.height
      )
    })
    .map((a) => a.uuid)
}

/** The union of the boxes of `uuids`; `undefined` when none has a box. */
export const unionBox = (
  boxes: Boxes,
  uuids: readonly string[],
): Box | undefined => {
  const found = uuids
    .map((uuid) => boxes.get(key(uuid)))
    .filter((b): b is Box => b !== undefined)
  if (found.length === 0) {
    return undefined
  }
  const left = Math.min(...found.map((b) => b.x))
  const top = Math.min(...found.map((b) => b.y))
  const right = Math.max(...found.map((b) => b.x + b.width))
  const bottom = Math.max(...found.map((b) => b.y + b.height))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * `uuids` and every member of a group among them, recursively, each once.
 * A selected group's children move once (Desktop
 * `AnnotationSelection.java:482-497`).
 */
export const withMembers = (
  list: readonly Annotation[],
  uuids: readonly string[],
): Annotation[] => {
  const byUuid = indexByUuid(list)
  const out = new Map<string, Annotation>()
  const visit = (uuid: string): void => {
    const a = byUuid.get(key(uuid))
    if (a === undefined || out.has(key(a.uuid))) {
      return
    }
    out.set(key(a.uuid), a)
    if (a.type === AnnotationType.Group) {
      String(a.fields['memberUUIDs'] ?? '')
        .split(',')
        .map((m) => m.trim())
        .filter((m) => m !== '')
        .forEach(visit)
    }
  }
  uuids.forEach(visit)
  return [...out.values()]
}

/** Arrows are recomputed from source and target; moving one has no effect. */
const movable = (a: Annotation): boolean =>
  a.type !== AnnotationType.Arrow && a.type !== AnnotationType.Unknown

/** Rounds to 1e-6 so a float drift does not show in the written string. */
const round = (v: number): number => Math.round(v * 1e6) / 1e6

/** Field updates that shift the selection by (dx, dy). */
export const moveUpdates = (
  list: readonly Annotation[],
  uuids: readonly string[],
  dx: number,
  dy: number,
): AnnotationUpdate[] =>
  dx === 0 && dy === 0
    ? []
    : withMembers(list, uuids)
        .filter(movable)
        .map((a) => ({
          uuid: a.uuid,
          patch: {
            fields: {
              x: round(num(a, 'x', 0) + dx),
              y: round(num(a, 'y', 0) + dy),
            },
          },
        }))

const MIN_SIDE = 1

/**
 * The box after dragging `handle` by (dx, dy). `keepAspect` (Shift) holds the
 * aspect ratio on corner handles only, as Desktop does.
 */
export const resizedBox = (
  from: Box,
  handle: Handle,
  dx: number,
  dy: number,
  keepAspect = false,
): Box => {
  let left = from.x
  let top = from.y
  let right = from.x + from.width
  let bottom = from.y + from.height
  if (handle.includes('w')) left = Math.min(left + dx, right - MIN_SIDE)
  if (handle.includes('e')) right = Math.max(right + dx, left + MIN_SIDE)
  if (handle.includes('n')) top = Math.min(top + dy, bottom - MIN_SIDE)
  if (handle.includes('s')) bottom = Math.max(bottom + dy, top + MIN_SIDE)
  let width = right - left
  let height = bottom - top
  if (keepAspect && handle.length === 2 && from.width > 0 && from.height > 0) {
    const scale = Math.max(width / from.width, height / from.height)
    width = from.width * scale
    height = from.height * scale
    if (handle.includes('w')) left = right - width
    if (handle.includes('n')) top = bottom - height
  }
  return { x: left, y: top, width, height }
}

/**
 * Field updates that scale the selection from the union box `from` to `to`.
 * Each annotation keeps its place relative to the union. Shape, Bounded Text
 * and Image change their box; Text, which has no box, scales its font size by
 * the width factor and saves it as an int (Desktop
 * `TextAnnotationImpl.java:290-312`); a group's members scale with it.
 */
export const resizeUpdates = (
  list: readonly Annotation[],
  boxes: Boxes,
  uuids: readonly string[],
  from: Box,
  to: Box,
): AnnotationUpdate[] => {
  if (from.width <= 0 || from.height <= 0) {
    return []
  }
  const sx = to.width / from.width
  const sy = to.height / from.height
  if (sx === 1 && sy === 1 && to.x === from.x && to.y === from.y) {
    return []
  }
  const mapX = (x: number): number => round(to.x + (x - from.x) * sx)
  const mapY = (y: number): number => round(to.y + (y - from.y) * sy)
  return withMembers(list, uuids)
    .filter(movable)
    .map((a): AnnotationUpdate => {
      const x = mapX(num(a, 'x', 0))
      const y = mapY(num(a, 'y', 0))
      switch (a.type) {
        case AnnotationType.Shape:
        case AnnotationType.BoundedText:
        case AnnotationType.Image: {
          const box = boxes.get(key(a.uuid))
          // Sizes are written in the units the string uses: legacy `zoom`
          // divides them on read.
          const zoom = num(a, 'zoom', 1) || 1
          const width = (box?.width ?? num(a, 'width', 100)) * sx * zoom
          const height = (box?.height ?? num(a, 'height', 100)) * sy * zoom
          return {
            uuid: a.uuid,
            patch: {
              fields: {
                x,
                y,
                width: round(Math.max(MIN_SIDE, width)),
                height: round(Math.max(MIN_SIDE, height)),
              },
            },
          }
        }
        case AnnotationType.Text: {
          const size = num(a, 'fontSize', 12)
          return {
            uuid: a.uuid,
            patch: {
              fields: { x, y, fontSize: Math.max(1, Math.round(size * sx)) },
            },
          }
        }
        default:
          return { uuid: a.uuid, patch: { fields: { x, y } } }
      }
    })
}

/** Clockwise angle in degrees from `centre` to `p` (y grows downward). */
export const angleAt = (centre: Point, p: Point): number =>
  (Math.atan2(p.y - centre.y, p.x - centre.x) * 180) / Math.PI

/** `deg` brought into [0, 360). */
const normalize = (deg: number): number => round(((deg % 360) + 360) % 360)

/**
 * Field updates that rotate the selection by `angle` degrees clockwise about
 * the union centre: each annotation's centre orbits it and each rotation adds
 * the angle (Desktop `AnnotationSelection.java:342-387`).
 */
export const rotateUpdates = (
  list: readonly Annotation[],
  boxes: Boxes,
  uuids: readonly string[],
  angle: number,
): AnnotationUpdate[] => {
  const union = unionBox(
    boxes,
    withMembers(list, uuids).map((a) => a.uuid),
  )
  if (union === undefined || angle === 0) {
    return []
  }
  const cx = union.x + union.width / 2
  const cy = union.y + union.height / 2
  const rad = (angle * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return withMembers(list, uuids)
    .filter(movable)
    .filter((a) => a.type !== AnnotationType.Group)
    .flatMap((a): AnnotationUpdate[] => {
      const box = boxes.get(key(a.uuid))
      if (box === undefined) {
        return []
      }
      const bx = box.x + box.width / 2 - cx
      const by = box.y + box.height / 2 - cy
      const nx = cx + bx * cos - by * sin
      const ny = cy + bx * sin + by * cos
      const shiftX = nx - (box.x + box.width / 2)
      const shiftY = ny - (box.y + box.height / 2)
      return [
        {
          uuid: a.uuid,
          patch: {
            fields: {
              x: round(num(a, 'x', 0) + shiftX),
              y: round(num(a, 'y', 0) + shiftY),
              rotation: normalize(num(a, 'rotation', 0) + angle),
            },
          },
        },
      ]
    })
}

/** Centre of each handle of `b`, in the units of `b`. */
export const handlePoints = (b: Box): Record<Handle, Point> => {
  const left = b.x
  const right = b.x + b.width
  const top = b.y
  const bottom = b.y + b.height
  const midX = b.x + b.width / 2
  const midY = b.y + b.height / 2
  return {
    nw: { x: left, y: top },
    n: { x: midX, y: top },
    ne: { x: right, y: top },
    e: { x: right, y: midY },
    se: { x: right, y: bottom },
    s: { x: midX, y: bottom },
    sw: { x: left, y: bottom },
    w: { x: left, y: midY },
  }
}

/** The handle of `b` within `tolerance` of `p`, all in one unit. */
export const handleAt = (
  b: Box,
  p: Point,
  tolerance: number,
): Handle | undefined => {
  const points = handlePoints(b)
  return HANDLES.find(
    (h) =>
      Math.abs(points[h].x - p.x) <= tolerance &&
      Math.abs(points[h].y - p.y) <= tolerance,
  )
}
