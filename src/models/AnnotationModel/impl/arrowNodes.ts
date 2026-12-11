import { type Annotation, AnnotationType } from '../Annotation'
import { updateAnnotation } from './crud'

/** A point in network units. */
export interface NodePoint {
  readonly x: number
  readonly y: number
}

/** A node's centre and size, network units. */
export interface NodeBox extends NodePoint {
  readonly id: string
  readonly width: number
  readonly height: number
}

/** `x,y` as two finite numbers, or `undefined`. */
export const parseNodePoint = (value: unknown): NodePoint | undefined => {
  if (typeof value !== 'string') return undefined
  const parts = value.split(',')
  if (parts.length !== 2) return undefined
  const [x, y] = parts.map((p) => (p.trim() === '' ? NaN : Number(p)))
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : undefined
}

/**
 * The saved `targetNode` point of an arrow that ends on a node, or
 * `undefined`. Desktop's precedence applies: a `targetPoint` or a
 * `targetAnnotation` wins over `targetNode` (`annotationPainter.ts`).
 */
export const nodeTargetOf = (a: Annotation): NodePoint | undefined => {
  if (
    a.type !== AnnotationType.Arrow ||
    a.fields['targetPoint'] !== undefined ||
    a.fields['targetAnnotation'] !== undefined
  ) {
    return undefined
  }
  return parseNodePoint(a.fields['targetNode'])
}

// Absorbs the last-digit difference between a centre written as text and the
// same centre read back from the node's layout.
const SLACK = 1e-6

/**
 * The last node whose box holds the point, as Desktop's picker returns
 * (`annotationLayers.ts` `nodeAt`). A node of unknown size has a zero box.
 */
export const nodeAtPoint = (
  nodes: readonly NodeBox[],
  p: NodePoint,
): string | undefined => {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]
    if (
      Math.abs(p.x - n.x) <= n.width / 2 + SLACK &&
      Math.abs(p.y - n.y) <= n.height / 2 + SLACK
    ) {
      return n.id
    }
  }
  return undefined
}

/**
 * Rewrites each node arrow's `targetNode` to its node's current centre, so the
 * saved point finds the node again after a reload. An arrow whose node
 * `nodeOf` or `centreOf` cannot name is left alone, as is one already at the
 * centre; every other field keeps its original text.
 */
export const retargetNodeArrows = (
  list: readonly Annotation[],
  centreOf: (nodeId: string) => NodePoint | undefined,
  nodeOf: (arrowUuid: string) => string | undefined,
): readonly Annotation[] => {
  let next = list
  for (const a of list) {
    const saved = nodeTargetOf(a)
    if (saved === undefined) continue
    const nodeId = nodeOf(a.uuid)
    const centre = nodeId === undefined ? undefined : centreOf(nodeId)
    if (centre === undefined) continue
    if (saved.x === centre.x && saved.y === centre.y) continue
    const result = updateAnnotation(next, a.uuid, {
      fields: { targetNode: `${centre.x},${centre.y}` },
    })
    if (result.ok) next = result.annotations
  }
  return next
}
