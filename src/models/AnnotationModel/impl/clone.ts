// Copies of annotations for a paste (and a duplicate): fresh uuids, with
// every reference between the copies remapped to the copies. Pure.

import { v4 as uuidv4 } from 'uuid'

import {
  type Annotation,
  type AnnotationInput,
  type AnnotationInputValue,
  AnnotationType,
  type KnownAnnotationType,
} from '../Annotation'
import { memberUuidsOf } from './groups'

export interface AnnotationOffset {
  readonly x: number
  readonly y: number
}

export interface ClonedAnnotations {
  /** Add inputs, ordered so `addAnnotations` validates each in turn. */
  readonly inputs: AnnotationInput[]
  /** Each copied uuid, lower-cased, to its copy's uuid. */
  readonly uuids: ReadonlyMap<string, string>
}

const key = (uuid: string): string => uuid.toLowerCase()

const refOf = (a: Annotation, field: string): string | undefined => {
  const value = a.fields[field]
  return value === undefined ? undefined : key(String(value))
}

/** Moves an `x,y` field value; one that does not parse is kept. */
const offsetPoint = (value: string, offset: AnnotationOffset): string => {
  const parts = value.split(',').map((p) => Number(p.trim()))
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) {
    return value
  }
  return `${parts[0] + offset.x},${parts[1] + offset.y}`
}

const zOf = (a: Annotation): number => {
  const z = a.fields['z']
  return typeof z === 'number' && Number.isInteger(z)
    ? z
    : Number.POSITIVE_INFINITY
}

/**
 * Copies `list` with fresh uuids, moved by `offset`, for adding to the
 * network whose annotations are `destination`.
 *
 * - `sourceAnnotation`, `targetAnnotation`, `memberUUIDs` and `parent` name
 *   the copies. A `parent` or member that was not copied is dropped.
 * - An arrow whose source was not copied is dropped. A `targetAnnotation`
 *   that was not copied is kept when `destination` has it, else the arrow is
 *   dropped. An arrow from or to a dropped arrow is dropped too.
 * - `x`, `y` and `targetPoint` move by `offset`. `targetNode` does not: it
 *   names a node by its centre, so the copy ends on the same node.
 * - `Unknown` annotations are not copied: an add cannot write them.
 *
 * The inputs run back to front, groups last, each arrow after the
 * annotations it names, so `addAnnotations` validates every reference and
 * the copies keep their paint order.
 */
export const cloneAnnotations = (
  list: readonly Annotation[],
  offset: AnnotationOffset,
  destination: readonly Annotation[] = [],
): ClonedAnnotations => {
  const byKey = new Map<string, Annotation>()
  list.forEach((a) => {
    if (a.type !== AnnotationType.Unknown && !byKey.has(key(a.uuid))) {
      byKey.set(key(a.uuid), a)
    }
  })
  const inDestination = new Set(destination.map((a) => key(a.uuid)))

  /** The copies an annotation must follow, or `undefined` when it cannot be copied. */
  const depsOf = (a: Annotation): string[] | undefined => {
    if (a.type !== AnnotationType.Arrow) return []
    const source = refOf(a, 'sourceAnnotation')
    if (source === undefined || !byKey.has(source)) return undefined
    const target = refOf(a, 'targetAnnotation')
    if (target === undefined || byKey.has(target)) {
      return target === undefined ? [source] : [source, target]
    }
    return inDestination.has(target) ? [source] : undefined
  }

  const index = new Map(list.map((a, i) => [a, i]))
  const candidates = [...byKey.values()].sort(
    (a, b) =>
      Number(a.type === AnnotationType.Group) -
        Number(b.type === AnnotationType.Group) ||
      zOf(b) - zOf(a) ||
      (index.get(a) ?? 0) - (index.get(b) ?? 0),
  )

  const visited = new Set<string>()
  const emitted = new Set<string>()
  const order: Annotation[] = []
  const visit = (a: Annotation): void => {
    const k = key(a.uuid)
    if (visited.has(k)) return
    visited.add(k)
    const deps = depsOf(a)
    if (deps === undefined) return
    // A group follows its members, so a nested group is added before the
    // group that lists it. It is copied with the members that were.
    const members =
      a.type === AnnotationType.Group
        ? memberUuidsOf(a)
            .map(key)
            .filter((m) => byKey.has(m))
        : []
    members.forEach((m) => visit(byKey.get(m)!))
    if (
      a.type === AnnotationType.Group &&
      !members.some((m) => emitted.has(m))
    ) {
      return
    }
    deps.forEach((d) => visit(byKey.get(d)!))
    // A dependency still missing was dropped, or is on a cycle.
    if (deps.every((d) => emitted.has(d))) {
      emitted.add(k)
      order.push(a)
    }
  }
  candidates.forEach(visit)

  const uuids = new Map<string, string>(
    order.map((a) => [key(a.uuid), uuidv4()]),
  )
  const copyOf = (ref: string): string | undefined => uuids.get(key(ref))

  const inputs = order.map((a): AnnotationInput => {
    const fields: Record<string, AnnotationInputValue> = {}
    for (const [field, value] of Object.entries(a.fields)) {
      if (field === 'z') continue
      if (field === 'parent') {
        const parent = copyOf(String(value))
        if (parent !== undefined) fields[field] = parent
        continue
      }
      fields[field] = value
    }
    for (const axis of ['x', 'y'] as const) {
      const value = fields[axis]
      if (typeof value === 'number') fields[axis] = value + offset[axis]
    }
    if (a.type === AnnotationType.Arrow) {
      fields['sourceAnnotation'] = copyOf(String(fields['sourceAnnotation']))!
      const target = fields['targetAnnotation']
      if (target !== undefined) {
        fields['targetAnnotation'] = copyOf(String(target)) ?? target
      }
      // `targetNode` is the node's centre, which finds the node again: it
      // stays put so the copy still ends on that node.
      const point = fields['targetPoint']
      if (point !== undefined) {
        fields['targetPoint'] = offsetPoint(String(point), offset)
      }
    }
    if (a.type === AnnotationType.Group) {
      fields['memberUUIDs'] = memberUuidsOf(a)
        .map(copyOf)
        .filter((m): m is string => m !== undefined)
        .join(',')
    }
    return {
      uuid: uuids.get(key(a.uuid))!,
      type: a.type as KnownAnnotationType,
      canvas: a.canvas,
      fields,
    }
  })
  return { inputs, uuids }
}
