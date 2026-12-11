// Typed CRUD, z-order and canvas moves over an annotation list (requirements
// AR, AW, AO). Every function is pure: it returns a new list, or the list it
// was given when any diagnostic is an error.
//
// Z-order: Desktop paints each canvas in descending `z`, so `z=0` is the
// front-most annotation, and it writes the list in no particular order. The
// `z` fields therefore decide the order, not list positions (a departure from
// AO1, which would reorder every Desktop file on its first edit). An index in
// `reorder` counts from the back of the canvas: 0 is the back-most. Every
// ordering change rewrites `z` on the canvas to 0..n-1, front to back (AO2).

import { v4 as uuidv4 } from 'uuid'

import {
  type Annotation,
  type AnnotationCanvas,
  type AnnotationInput,
  type AnnotationInputValue,
  type AnnotationPatch,
  AnnotationType,
  type AnnotationUpdate,
  type AnnotationValue,
} from '../Annotation'
import {
  type AnnotationCode,
  type AnnotationDiagnostic,
  type AnnotationResult,
  AnnotationWriteCode,
} from '../AnnotationDiagnostic'
import {
  ARROW_TARGETS,
  BASELINE_NUMBERS,
  CLASS_NAMES,
  classify,
  COERCED_NUMBERS,
  INTEGER,
  NUMBER,
  REQUIRED_FIELDS,
  TYPE_NUMBERS,
  UUID,
} from './schema'
import { imageUrlToken } from './create'
import { memberUuidsOf } from './groups'
import { buildAnnotation } from './serialize'

type List = readonly Annotation[]

const CANVASES: readonly string[] = ['foreground', 'background']
/**
 * Fields an update may change on an `Unknown` annotation (AT3). `parent` is
 * group membership, which Desktop writes on every type.
 */
const UNKNOWN_SAFE = new Set(['name', 'x', 'y', 'rotation', 'z', 'parent'])
const POINT = /^\s*[^,\s]+\s*,\s*[^,\s]+\s*$/
/** Sizes that cannot be negative. */
const SIZES = ['width', 'height']

const lower = (uuid: string): string => uuid.toLowerCase()

const isInputValue = (value: unknown): value is AnnotationInputValue =>
  typeof value === 'string' ||
  typeof value === 'number' ||
  typeof value === 'boolean'

const error = (
  code: AnnotationCode,
  message: string,
  index?: number,
): AnnotationDiagnostic => ({ code, severity: 'error', message, index })

const failed = <T>(
  annotations: List,
  diagnostics: readonly AnnotationDiagnostic[],
): AnnotationResult<T> => ({ ok: false, annotations, diagnostics })

const succeeded = <T>(annotations: List, value: T): AnnotationResult<T> => ({
  ok: true,
  value,
  annotations,
  diagnostics: [],
})

const findIndex = (list: List, uuid: string): number => {
  const key = uuid.toLowerCase()
  return list.findIndex((a) => a.uuid.toLowerCase() === key)
}

/** The annotations a reference may name, by lower-case uuid. */
type Refs = ReadonlyMap<string, Annotation>

/** Every annotation in `list`, by lower-case uuid. */
const byUuid = (list: List): Map<string, Annotation> =>
  new Map(list.map((a) => [a.uuid.toLowerCase(), a]))

const notFound = <T>(list: List, uuid: string): AnnotationResult<T> =>
  failed(list, [
    error(AnnotationWriteCode.NotFound, `no annotation has uuid ${uuid}`),
  ])

/** The error for a field value that is `null`, an object or an array. */
const valueError = (
  key: string,
  value: unknown,
  index?: number,
): AnnotationDiagnostic => {
  const kind =
    value === null
      ? 'null'
      : Array.isArray(value)
        ? 'an array'
        : `a value of type ${typeof value}`
  return error(
    AnnotationWriteCode.FieldTypeMismatch,
    `field ${key} is ${kind}; give a string, a number or a boolean`,
    index,
  )
}

/** Returns the annotation with this uuid, compared without case (AR1). */
export const getAnnotation = (
  list: List,
  uuid: string,
): Annotation | undefined => {
  const index = findIndex(list, uuid)
  return index === -1 ? undefined : list[index]
}

/** Every annotation, in list order (AR2). */
export const listAnnotations = (list: List): Annotation[] => [...list]

const toValue = (
  key: string,
  value: AnnotationInputValue,
  type: AnnotationType,
): AnnotationValue => {
  if (typeof value === 'boolean') {
    return String(value)
  }
  // An image URL holding `=` or `|` is stored as the token the image dialog
  // writes. One holding neither is already a token, or needs none.
  if (
    type === AnnotationType.Image &&
    key === 'URL' &&
    typeof value === 'string' &&
    /[|=]/.test(value)
  ) {
    return imageUrlToken(value)
  }
  const coerced =
    type === AnnotationType.Unknown
      ? BASELINE_NUMBERS.includes(key) || key === 'z'
      : COERCED_NUMBERS.has(key)
  const valid = key === 'z' ? INTEGER : NUMBER
  return coerced && typeof value === 'string' && valid.test(value)
    ? Number(value)
    : value
}

/** The uuids an arrow or a group names, lower-cased. */
const refsOf = (annotation: Annotation): string[] => {
  if (annotation.type === AnnotationType.Group) {
    return memberUuidsOf(annotation).map(lower)
  }
  if (annotation.type !== AnnotationType.Arrow) {
    return []
  }
  return ['sourceAnnotation', 'targetAnnotation'].flatMap((key) => {
    const ref = annotation.fields[key]
    return ref === undefined ? [] : [lower(String(ref))]
  })
}

/**
 * True when the references of an arrow, followed through other arrows, or
 * the members of a group, followed through other groups, lead back to it.
 */
const reachesItself = (annotation: Annotation, refs: Refs): boolean => {
  const own = lower(annotation.uuid)
  const seen = new Set<string>()
  const pending = refsOf(annotation)
  while (pending.length > 0) {
    const ref = pending.pop() as string
    if (ref === own) {
      return true
    }
    if (seen.has(ref)) {
      continue
    }
    seen.add(ref)
    const next = refs.get(ref)
    if (next !== undefined && next.type === annotation.type) {
      pending.push(...refsOf(next))
    }
  }
  return false
}

const with_ = (
  annotation: Annotation,
  changes: {
    canvas?: AnnotationCanvas
    fields?: Record<string, AnnotationValue>
  },
): Annotation =>
  buildAnnotation(
    annotation.uuid,
    annotation.className,
    changes.canvas ?? annotation.canvas,
    changes.fields ?? annotation.fields,
    annotation.text,
  )

/**
 * The structural errors in one annotation, as an add or update would write
 * it (§8, §9.1). `refs` holds every other annotation in the list it will be
 * part of, by lower-case uuid, for references.
 */
const writeErrors = (
  annotation: Annotation,
  refs: Refs,
  index?: number,
): AnnotationDiagnostic[] => {
  const errors: AnnotationDiagnostic[] = []
  const report = (code: AnnotationCode, message: string): void => {
    errors.push(error(code, message, index))
  }
  const { fields, type } = annotation
  const present = (key: string): boolean =>
    Object.prototype.hasOwnProperty.call(fields, key)

  if (!UUID.test(annotation.uuid)) {
    report(
      AnnotationWriteCode.MalformedUuid,
      `uuid ${annotation.uuid} is not a UUID`,
    )
  }
  for (const [key, value] of Object.entries(fields)) {
    if (key === '' || /[|=]/.test(key) || /[|=]/.test(String(value))) {
      report(
        AnnotationWriteCode.ParseFailure,
        `field ${key} holds | or =, which the format cannot escape`,
      )
    }
  }
  // An Unknown annotation gets the baseline checks only (AT3, AF18).
  const unknown = type === AnnotationType.Unknown
  const custom = String(fields['shapeType'] ?? '').toUpperCase() === 'CUSTOM'
  const required = [
    'name',
    'x',
    'y',
    'z',
    ...REQUIRED_FIELDS[type],
    ...(custom ? ['customShape'] : []),
  ]
  for (const key of required.filter((k) => !present(k))) {
    report(
      AnnotationWriteCode.MissingRequiredField,
      `${type} annotation needs ${key}`,
    )
  }
  const numbers = unknown
    ? BASELINE_NUMBERS
    : [...BASELINE_NUMBERS, ...TYPE_NUMBERS]
  for (const key of numbers) {
    const value = fields[key]
    if (
      value !== undefined &&
      (typeof value === 'number' ? !Number.isFinite(value) : true)
    ) {
      report(
        AnnotationWriteCode.FieldTypeMismatch,
        `${key} ${String(value)} is not a number`,
      )
    }
  }
  const z = fields['z']
  if (z !== undefined && !INTEGER.test(String(z))) {
    report(
      AnnotationWriteCode.FieldTypeMismatch,
      `z ${String(z)} is not an integer`,
    )
  }

  if (unknown) {
    return errors
  }

  for (const key of SIZES) {
    const value = fields[key]
    if (typeof value === 'number' && value < 0) {
      report(
        AnnotationWriteCode.FieldTypeMismatch,
        `${key} ${value} is negative`,
      )
    }
  }

  if (type === AnnotationType.Group) {
    const own = lower(annotation.uuid)
    const members = memberUuidsOf(annotation)
    const dangling = members.filter(
      (m) => lower(m) === own || !refs.has(lower(m)),
    )
    // A member may also name its group by `parent`, as Desktop writes it.
    const named = (): boolean =>
      [...refs.values()].some(
        (a) => lower(String(a.fields['parent'] ?? '')) === own,
      )
    if (members.length === 0 && !named()) {
      report(
        AnnotationWriteCode.MissingRequiredField,
        'Group annotation needs memberUUIDs naming at least one annotation',
      )
    }
    for (const member of dangling) {
      report(
        AnnotationWriteCode.UnresolvedReference,
        `group member ${member} names no other annotation`,
      )
    }
    if (dangling.length === 0 && reachesItself(annotation, refs)) {
      report(
        AnnotationWriteCode.UnresolvedReference,
        'group contains itself through its member groups',
      )
    }
  }

  if (type === AnnotationType.Arrow) {
    const targets = ARROW_TARGETS.filter(present)
    if (targets.length === 0) {
      report(
        AnnotationWriteCode.MissingArrowTarget,
        'arrow needs one of targetPoint, targetAnnotation, targetNode',
      )
    } else if (targets.length > 1) {
      report(
        AnnotationWriteCode.AmbiguousArrowTarget,
        `arrow has ${targets.join(', ')}; give one`,
      )
    }
    const own = annotation.uuid.toLowerCase()
    const resolves = (ref: AnnotationValue | undefined): boolean => {
      const key = String(ref ?? '').toLowerCase()
      return key !== own && refs.has(key)
    }
    if (!resolves(fields['sourceAnnotation'])) {
      report(
        AnnotationWriteCode.UnresolvedReference,
        `arrow source ${String(fields['sourceAnnotation'] ?? '(none)')} names no other annotation`,
      )
    }
    if (present('targetAnnotation') && !resolves(fields['targetAnnotation'])) {
      report(
        AnnotationWriteCode.UnresolvedReference,
        `arrow target ${String(fields['targetAnnotation'])} names no other annotation`,
      )
    }
    if (
      resolves(fields['sourceAnnotation']) &&
      (!present('targetAnnotation') || resolves(fields['targetAnnotation'])) &&
      reachesItself(annotation, refs)
    ) {
      report(
        AnnotationWriteCode.UnresolvedReference,
        'arrow reaches itself through other arrows',
      )
    }
    for (const key of ['targetPoint', 'targetNode'].filter(present)) {
      const parts = String(fields[key]).split(',')
      if (
        !POINT.test(String(fields[key])) ||
        parts.some((p) => !NUMBER.test(p.trim()))
      ) {
        report(
          AnnotationWriteCode.FieldTypeMismatch,
          `${key} ${String(fields[key])} is not x,y`,
        )
      }
    }
  }
  return errors
}

/**
 * An annotation's paint depth: its integer `z`, larger is further back.
 * A missing or non-integer `z` is `+Infinity`, the back.
 */
export const zOf = (annotation: Annotation): number => {
  const z = annotation.fields['z']
  return typeof z === 'number' && Number.isInteger(z)
    ? z
    : Number.POSITIVE_INFINITY
}

/**
 * List indices of a canvas's annotations, back to front: descending `z`,
 * ties in list order. A missing or broken `z` sorts to the back.
 */
export const paintOrder = (list: List, canvas: AnnotationCanvas): number[] =>
  list
    .map((annotation, index) => ({ annotation, index }))
    .filter(({ annotation }) => annotation.canvas === canvas)
    .sort((a, b) => {
      const za = zOf(a.annotation)
      const zb = zOf(b.annotation)
      return za === zb ? a.index - b.index : zb - za
    })
    .map(({ index }) => index)

/** Rewrites `z` along `order` (back to front) to n-1..0; unchanged ones keep their string. */
const renumber = (list: Annotation[], order: readonly number[]): void => {
  order.forEach((index, position) => {
    const z = order.length - 1 - position
    const annotation = list[index]
    if (annotation.fields['z'] !== z) {
      list[index] = with_(annotation, { fields: { ...annotation.fields, z } })
    }
  })
}

/** Adds one annotation at the front of its canvas (AW1, AW3, AW4). */
export const addAnnotation = (
  list: List,
  input: AnnotationInput,
): AnnotationResult<string> => {
  const result = addAnnotations(list, [input])
  return result.ok
    ? { ...result, value: result.value?.[0] }
    : failed(list, result.diagnostics)
}

/**
 * Adds every input or none (AW2); errors carry the input's index. Each input
 * goes to the front of its canvas, so a batch ends in input order, the last
 * input front-most; an input with `fields.z` goes to that place in its
 * canvas as the earlier inputs left it. Uuids are looked up in a map, and each
 * canvas is sorted once and renumbered once, after the last input.
 */
export const addAnnotations = (
  list: List,
  inputs: readonly AnnotationInput[],
): AnnotationResult<string[]> => {
  const next = [...list]
  const errors: AnnotationDiagnostic[] = []
  const uuids: string[] = []
  const used = byUuid(list)
  /** Per canvas that gains an annotation: its paint order, back to front. */
  const orders = new Map<AnnotationCanvas, number[]>()
  inputs.forEach((input, index) => {
    const className = Object.prototype.hasOwnProperty.call(
      CLASS_NAMES,
      input.type,
    )
      ? CLASS_NAMES[input.type as keyof typeof CLASS_NAMES]
      : undefined
    if (className === undefined) {
      errors.push(
        error(
          AnnotationWriteCode.UnknownType,
          `type ${String(input.type)} is not one of ${Object.keys(CLASS_NAMES).join(', ')}`,
          index,
        ),
      )
      return
    }
    if (!CANVASES.includes(input.canvas)) {
      errors.push(
        error(
          AnnotationWriteCode.InvalidCanvas,
          `canvas ${String(input.canvas)} is not foreground or background`,
          index,
        ),
      )
      return
    }
    const uuid = input.uuid ?? uuidv4()
    if (input.uuid !== undefined && used.has(uuid.toLowerCase())) {
      errors.push(
        error(
          AnnotationWriteCode.UuidCollision,
          `uuid ${uuid} is already used`,
          index,
        ),
      )
      return
    }
    const type = classify(className)
    const fields: Record<string, AnnotationValue> = {}
    for (const [key, value] of Object.entries(input.fields)) {
      if (value === undefined) {
        continue
      }
      if (key === 'uuid' || key === 'type' || key === 'canvas') {
        errors.push(
          error(
            AnnotationWriteCode.ImmutableField,
            `${key} is not a field; pass it beside fields`,
            index,
          ),
        )
        continue
      }
      if (!isInputValue(value)) {
        errors.push(valueError(key, value, index))
        continue
      }
      fields[key] = toValue(key, value, type)
    }
    // Front of the canvas unless the input names a place.
    fields['z'] ??= 0
    const annotation = buildAnnotation(
      uuid,
      className,
      input.canvas,
      fields,
      {},
    )
    const own = writeErrors(annotation, used, index)
    if (own.length > 0) {
      errors.push(...own)
      return
    }
    const order = orders.get(input.canvas) ?? paintOrder(list, input.canvas)
    const z = annotation.fields['z'] as number
    if (z < 0 || z > order.length) {
      errors.push(
        error(
          AnnotationWriteCode.InvalidIndex,
          `z ${z} is outside 0..${order.length}`,
          index,
        ),
      )
      return
    }
    used.set(uuid.toLowerCase(), annotation)
    order.splice(order.length - z, 0, next.length)
    orders.set(input.canvas, order)
    next.push(annotation)
    uuids.push(uuid)
  })
  if (errors.length > 0) {
    return failed(list, errors)
  }
  for (const order of orders.values()) {
    renumber(next, order)
  }
  return succeeded(next, uuids)
}

/**
 * Merges a patch into one annotation (AW6) and re-validates it (AW7). Only
 * errors the patch introduces reject it, so an annotation read with a
 * problem can still be moved. A canvas change is `moveToCanvas` (AW9).
 */
export const updateAnnotation = (
  list: List,
  uuid: string,
  patch: AnnotationPatch,
): AnnotationResult<Annotation> => {
  const index = findIndex(list, uuid)
  if (index === -1) {
    return notFound(list, uuid)
  }
  const before = list[index]
  const errors: AnnotationDiagnostic[] = []
  const patchFields = patch.fields ?? {}
  for (const key of ['uuid', 'type', 'canvas']) {
    if (Object.prototype.hasOwnProperty.call(patchFields, key)) {
      errors.push(
        error(
          AnnotationWriteCode.ImmutableField,
          key === 'canvas'
            ? 'set canvas through patch.canvas'
            : `${key} cannot change; delete and add instead`,
        ),
      )
    }
  }
  if (patch.canvas !== undefined && !CANVASES.includes(patch.canvas)) {
    errors.push(
      error(
        AnnotationWriteCode.InvalidCanvas,
        `canvas ${String(patch.canvas)} is not foreground or background`,
      ),
    )
  }
  for (const [key, value] of Object.entries(patchFields)) {
    if (value !== undefined && !isInputValue(value)) {
      errors.push(valueError(key, value))
    }
  }
  if (before.type === AnnotationType.Unknown) {
    // Clearing a field the annotation does not have changes nothing.
    const unsafe = Object.entries(patchFields)
      .filter(([k, v]) => v !== undefined || Object.hasOwn(before.fields, k))
      .map(([k]) => k)
      .filter((k) => !UNKNOWN_SAFE.has(k))
    if (unsafe.length > 0) {
      errors.push(
        error(
          AnnotationWriteCode.UnknownType,
          `${before.className} is an unknown type; only ${[...UNKNOWN_SAFE].join(', ')} and canvas may change`,
        ),
      )
    }
  }
  if (errors.length > 0) {
    return failed(list, errors)
  }

  const fields: Record<string, AnnotationValue> = { ...before.fields }
  for (const [key, value] of Object.entries(patchFields)) {
    if (value === undefined) {
      delete fields[key]
    } else {
      fields[key] = toValue(key, value, before.type)
    }
  }
  const keys = Object.keys(fields)
  const unchanged =
    keys.length === Object.keys(before.fields).length &&
    keys.every((k) => fields[k] === before.fields[k]) &&
    (patch.canvas === undefined || patch.canvas === before.canvas)
  if (unchanged) {
    // Keep the annotation as read: rebuilding it would rewrite its string in
    // canonical field order, a change the user never made.
    return succeeded(list, before)
  }
  const after = with_(before, { fields })
  const next = [...list]
  next[index] = after
  // An update keeps the uuid, so both lists hold the same uuids.
  const refs = byUuid(list)
  const known = new Set(writeErrors(before, refs).map((d) => d.message))
  const added = writeErrors(after, refs).filter((d) => !known.has(d.message))
  if (added.length > 0) {
    return failed(list, added)
  }
  let result: List = next
  const canvasChanged =
    patch.canvas !== undefined && patch.canvas !== before.canvas
  if (patch.canvas !== undefined && canvasChanged) {
    const moved = moveToCanvas(next, before.uuid, patch.canvas)
    if (!moved.ok) {
      return failed(list, moved.diagnostics)
    }
    result = moved.annotations
  }
  // A new `z` is a place in the paint order: the rest of the canvas makes
  // room, so the canvas stays numbered 0..n-1. On a canvas move the patch's
  // `z` is a place on the new canvas, even when it equals the old value.
  const z = after.fields['z']
  const placed =
    z !== before.fields['z'] ||
    (canvasChanged && patchFields['z'] !== undefined)
  if (placed && typeof z === 'number') {
    const order = paintOrder(result, result[index].canvas).filter(
      (i) => i !== index,
    )
    if (z < 0 || z > order.length) {
      return failed(list, [
        error(
          AnnotationWriteCode.InvalidIndex,
          `z ${z} is outside 0..${order.length}`,
        ),
      ])
    }
    const renumbered = [...result]
    order.splice(order.length - z, 0, index)
    renumber(renumbered, order)
    result = renumbered
  }
  return succeeded(result, result[index])
}

/**
 * Applies every update in order, or none: the first rejected one fails the
 * batch, its errors carrying the update's index. The value holds each
 * updated annotation as it stands after the whole batch.
 */
export const updateAnnotations = (
  list: List,
  updates: readonly AnnotationUpdate[],
): AnnotationResult<Annotation[]> => {
  let next = list
  for (const [index, { uuid, patch }] of updates.entries()) {
    const result = updateAnnotation(next, uuid, patch)
    if (!result.ok) {
      return failed(
        list,
        result.diagnostics.map((d) => ({ ...d, index })),
      )
    }
    next = result.annotations
  }
  const updated = updates.map(({ uuid }) => next[findIndex(next, uuid)])
  return succeeded(next, updated)
}

/**
 * Deletes annotations, every arrow that points from or to one of them,
 * transitively (AW11, AW12), and their uuids from group member lists. A
 * group left with no members, listed or naming it by `parent`, goes too,
 * up through nested groups; `cascaded`
 * lists those groups and arrows. Members of a deleted group stay (AW13 is
 * deferred).
 */
export const deleteAnnotations = (
  list: List,
  uuids: readonly string[],
): AnnotationResult<{ cascaded: string[] }> => {
  const missing = uuids.flatMap((uuid, index) =>
    findIndex(list, uuid) === -1
      ? [
          error(
            AnnotationWriteCode.NotFound,
            `no annotation has uuid ${uuid}`,
            index,
          ),
        ]
      : [],
  )
  if (missing.length > 0) {
    return failed(list, missing)
  }
  const gone = new Set(uuids.map((uuid) => uuid.toLowerCase()))
  const requested = new Set(gone)
  // A group's members are the uuids it lists plus every annotation whose
  // `parent` names it, as `groupParents` counts them.
  const namedBy = new Map<string, string[]>()
  for (const a of list) {
    const parent = a.fields['parent']
    if (parent !== undefined) {
      const group = String(parent).trim().toLowerCase()
      namedBy.set(group, [...(namedBy.get(group) ?? []), a.uuid.toLowerCase()])
    }
  }
  // An arrow goes with either end; a group goes once its last member does.
  // Each can empty a group or orphan an arrow, so repeat until stable.
  const goes = (annotation: Annotation): boolean => {
    if (annotation.type === AnnotationType.Arrow) {
      return ['sourceAnnotation', 'targetAnnotation'].some((k) =>
        gone.has(String(annotation.fields[k] ?? '').toLowerCase()),
      )
    }
    if (annotation.type !== AnnotationType.Group) {
      return false
    }
    const members = annotation.fields['memberUUIDs']
    const keys = [
      ...(typeof members === 'string' ? members.split(',') : []).map((m) =>
        m.trim().toLowerCase(),
      ),
      ...(namedBy.get(annotation.uuid.toLowerCase()) ?? []),
    ].filter((m) => m !== '')
    return keys.length > 0 && keys.every((m) => gone.has(m))
  }
  let grew = true
  while (grew) {
    grew = false
    for (const annotation of list) {
      const key = annotation.uuid.toLowerCase()
      if (!gone.has(key) && goes(annotation)) {
        gone.add(key)
        grew = true
      }
    }
  }
  const cascaded = list
    .filter((a) => gone.has(a.uuid.toLowerCase()))
    .filter((a) => !requested.has(a.uuid.toLowerCase()))
    .map((a) => a.uuid)
  const next = list
    .filter((a) => !gone.has(a.uuid.toLowerCase()))
    .map((a) => {
      const members = a.fields['memberUUIDs']
      if (a.type !== AnnotationType.Group || typeof members !== 'string') {
        return a
      }
      const kept = members
        .split(',')
        .filter((m) => !gone.has(m.trim().toLowerCase()))
      if (kept.length === members.split(',').length) {
        return a
      }
      const fields = { ...a.fields }
      if (kept.length === 0) {
        delete fields['memberUUIDs']
      } else {
        fields['memberUUIDs'] = kept.join(',')
      }
      return with_(a, { fields })
    })
  // Only a canvas that lost an annotation has a gap to close.
  const emptied = new Set(
    list.filter((a) => gone.has(a.uuid.toLowerCase())).map((a) => a.canvas),
  )
  for (const canvas of emptied) {
    renumber(next, paintOrder(next, canvas))
  }
  return succeeded(next, { cascaded })
}

export const deleteAnnotation = (
  list: List,
  uuid: string,
): AnnotationResult<{ cascaded: string[] }> => deleteAnnotations(list, [uuid])

/**
 * Moves an annotation to `newIndex` within its canvas, counted from the
 * back (AO3, AO4).
 */
export const reorderAnnotation = (
  list: List,
  uuid: string,
  newIndex: number,
): AnnotationResult<{ oldIndex: number }> => {
  const index = findIndex(list, uuid)
  if (index === -1) {
    return notFound(list, uuid)
  }
  const order = paintOrder(list, list[index].canvas)
  if (!Number.isInteger(newIndex) || newIndex < 0 || newIndex >= order.length) {
    return failed(list, [
      error(
        AnnotationWriteCode.InvalidIndex,
        `index ${newIndex} is outside 0..${order.length - 1}`,
      ),
    ])
  }
  const oldIndex = order.indexOf(index)
  order.splice(oldIndex, 1)
  order.splice(newIndex, 0, index)
  const next = [...list]
  renumber(next, order)
  return succeeded(next, { oldIndex })
}

const moveBy = (
  list: List,
  uuid: string,
  to: (oldIndex: number, count: number) => number,
): AnnotationResult<{ oldIndex: number }> => {
  const index = findIndex(list, uuid)
  if (index === -1) {
    return notFound(list, uuid)
  }
  const order = paintOrder(list, list[index].canvas)
  return reorderAnnotation(list, uuid, to(order.indexOf(index), order.length))
}

export const moveToFront = (list: List, uuid: string) =>
  moveBy(list, uuid, (_, count) => count - 1)
export const moveToBack = (list: List, uuid: string) =>
  moveBy(list, uuid, () => 0)
/** A no-op on the front-most annotation (AO7). */
export const moveForward = (list: List, uuid: string) =>
  moveBy(list, uuid, (old, count) => Math.min(old + 1, count - 1))
/** A no-op on the back-most annotation (AO7). */
export const moveBackward = (list: List, uuid: string) =>
  moveBy(list, uuid, (old) => Math.max(old - 1, 0))

/**
 * Moves an annotation to the front of another canvas and closes the gap it
 * leaves (AO5). On its own canvas it moves to the front.
 */
export const moveToCanvas = (
  list: List,
  uuid: string,
  canvas: AnnotationCanvas,
): AnnotationResult<{ oldCanvas: AnnotationCanvas; oldIndex: number }> => {
  const index = findIndex(list, uuid)
  if (index === -1) {
    return notFound(list, uuid)
  }
  if (!CANVASES.includes(canvas)) {
    return failed(list, [
      error(
        AnnotationWriteCode.InvalidCanvas,
        `canvas ${String(canvas)} is not foreground or background`,
      ),
    ])
  }
  const before = list[index]
  const oldIndex = paintOrder(list, before.canvas).indexOf(index)
  if (canvas === before.canvas) {
    const front = moveToFront(list, uuid)
    return front.ok
      ? succeeded(front.annotations, { oldCanvas: canvas, oldIndex })
      : failed(list, front.diagnostics)
  }
  const next = [...list]
  next[index] = with_(before, { canvas })
  renumber(next, paintOrder(next, before.canvas))
  const order = paintOrder(next, canvas).filter((i) => i !== index)
  renumber(next, [...order, index])
  return succeeded(next, { oldCanvas: before.canvas, oldIndex })
}
