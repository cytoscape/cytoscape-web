// The annotation panel's tree for one layer, as Desktop's Annotation panel
// lists it. Pure.
//
// - Rows are front-most first (Desktop: top of list = front, `z=0`).
// - A group nests its members; it appears under a layer when any member,
//   at any depth, paints on that layer, so a group spanning both layers shows
//   under both (`AnnotationTree.java:206-229`).
// - A group sits among its siblings at its front-most member's position.
//   A group with no painted member is dropped (`AnnotationNode.java:114-125`).

import {
  type Annotation,
  type AnnotationCanvas,
  AnnotationType,
  groupParents,
  paintOrder,
} from '../../models/AnnotationModel'

export interface AnnotationTreeNode {
  readonly annotation: Annotation
  readonly children: readonly AnnotationTreeNode[]
}

const key = (uuid: string): string => uuid.toLowerCase()

/**
 * The group each annotation sits under in the tree. Only a group counts as a
 * parent, and a link that would close a cycle is dropped.
 */
const treeParents = (list: readonly Annotation[]): Map<string, Annotation> => {
  const raw = groupParents(list)
  const parents = new Map<string, Annotation>()
  for (const a of list) {
    const parent = raw.get(key(a.uuid))
    if (parent === undefined || parent.type !== AnnotationType.Group) {
      continue
    }
    // Walk up from the parent; reaching `a` again means a cycle.
    let up: Annotation | undefined = parent
    const seen = new Set<string>()
    let cycle = false
    while (up !== undefined && !seen.has(key(up.uuid))) {
      if (key(up.uuid) === key(a.uuid)) {
        cycle = true
        break
      }
      seen.add(key(up.uuid))
      up = raw.get(key(up.uuid))
    }
    if (!cycle) {
      parents.set(key(a.uuid), parent)
    }
  }
  return parents
}

export const annotationTree = (
  list: readonly Annotation[],
  canvas: AnnotationCanvas,
): AnnotationTreeNode[] => {
  const parents = treeParents(list)
  const children = new Map<string, Annotation[]>()
  for (const a of list) {
    const parent = parents.get(key(a.uuid))
    if (parent !== undefined) {
      const siblings = children.get(key(parent.uuid)) ?? []
      siblings.push(a)
      children.set(key(parent.uuid), siblings)
    }
  }
  // Paint position on this layer, back to front: higher is further front.
  const rank = new Map<string, number>()
  paintOrder(list, canvas).forEach((index, position) => {
    if (list[index].type !== AnnotationType.Group) {
      rank.set(key(list[index].uuid), position)
    }
  })

  interface Built {
    node: AnnotationTreeNode
    front: number
  }
  const build = (a: Annotation, path: Set<string>): Built | undefined => {
    if (path.has(key(a.uuid))) {
      return undefined
    }
    if (a.type !== AnnotationType.Group) {
      const front = rank.get(key(a.uuid))
      return front === undefined
        ? undefined
        : { node: { annotation: a, children: [] }, front }
    }
    const inner = new Set(path).add(key(a.uuid))
    const built = order(
      (children.get(key(a.uuid)) ?? []).map((c) => build(c, inner)),
    )
    if (built.length === 0) {
      return undefined
    }
    return {
      node: { annotation: a, children: built.map((b) => b.node) },
      front: Math.max(...built.map((b) => b.front)),
    }
  }
  const order = (built: (Built | undefined)[]): Built[] =>
    built
      .filter((b): b is Built => b !== undefined)
      .sort((x, y) => y.front - x.front)

  return order(
    list
      .filter((a) => !parents.has(key(a.uuid)))
      .map((a) => build(a, new Set())),
  ).map((b) => b.node)
}
