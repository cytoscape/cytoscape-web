// src/app-api/core/annotationApi.ts
// Framework-agnostic annotation API — zero React imports.
//
// A thin layer over AnnotationStore, which writes `__Annotations` back to the
// network summary on every change and marks the network modified. This file
// adds what the store does not: the network must exist, the model's
// diagnostics become an ApiFailure, and nothing throws across the boundary.
//
// Each write that changes the list is one undo entry, `SET_ANNOTATIONS`,
// posted through `editAnnotations` like a canvas edit. API writes and canvas
// edits share one stack in the order they happened, so each entry's patch
// applies to the list the entry after it left, and undo of an earlier canvas
// edit never drops an API change.

import {
  AnnotationEditLabel,
  editAnnotations,
} from '../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../data/hooks/stores/AnnotationStore'
import { useNetworkSummaryStore } from '../../data/hooks/stores/NetworkSummaryStore'
import {
  type Annotation,
  type AnnotationCanvas,
  type AnnotationInput,
  type AnnotationPatch,
  type AnnotationResult,
  AnnotationType,
  type AnnotationUpdate,
  getAnnotation,
  paintOrder,
} from '../../models/AnnotationModel'
import { IdType } from '../../models/IdType'
import {
  AnnotationCodes,
  type ApiErrorCodeDef,
  type ApiResult,
  AppCodes,
  fail,
  ok,
} from '../types/ApiResult'

// ── Types ──────────────────────────────────────────────────────────────────

export interface ListAnnotationsOptions {
  /** Only annotations on this canvas. */
  readonly canvas?: AnnotationCanvas
  /** Only annotations of this type (`'Unknown'` for unrecognised classes). */
  readonly type?: AnnotationType
}

export interface AnnotationApi {
  /** One annotation by uuid, compared without case. */
  getAnnotation(networkId: IdType, uuid: string): ApiResult<Annotation>
  /** The network's annotations in `__Annotations` list order. */
  listAnnotations(
    networkId: IdType,
    options?: ListAnnotationsOptions,
  ): ApiResult<Annotation[]>
  /** A canvas's annotation uuids in paint order, back to front. */
  getPaintOrder(
    networkId: IdType,
    canvas: AnnotationCanvas,
  ): ApiResult<string[]>
  /** Adds one annotation at the front of its canvas. */
  addAnnotation(
    networkId: IdType,
    input: AnnotationInput,
  ): ApiResult<{ uuid: string }>
  /** Adds every input or none. */
  addAnnotations(
    networkId: IdType,
    inputs: readonly AnnotationInput[],
  ): ApiResult<{ uuids: string[] }>
  /** Merges a patch into one annotation; returns it as written. */
  updateAnnotation(
    networkId: IdType,
    uuid: string,
    patch: AnnotationPatch,
  ): ApiResult<Annotation>
  /** Applies every update in order, or none. */
  updateAnnotations(
    networkId: IdType,
    updates: readonly AnnotationUpdate[],
  ): ApiResult<Annotation[]>
  /**
   * Deletes one annotation and every arrow attached to it, transitively, and
   * every group it leaves with no members. `cascaded` lists the arrows and
   * groups deleted with it.
   */
  deleteAnnotation(
    networkId: IdType,
    uuid: string,
  ): ApiResult<{ cascaded: string[] }>
  /** Deletes every listed annotation or none, with the same cascade. */
  deleteAnnotations(
    networkId: IdType,
    uuids: readonly string[],
  ): ApiResult<{ cascaded: string[] }>
  /**
   * Moves an annotation to `newIndex` in its canvas's paint order, counted
   * from the back (0 is the back-most). `oldIndex` counts the same way.
   */
  reorderAnnotation(
    networkId: IdType,
    uuid: string,
    newIndex: number,
  ): ApiResult<{ oldIndex: number }>
  moveToFront(networkId: IdType, uuid: string): ApiResult<{ oldIndex: number }>
  moveToBack(networkId: IdType, uuid: string): ApiResult<{ oldIndex: number }>
  /** One step toward the front; a no-op on the front-most. */
  moveForward(networkId: IdType, uuid: string): ApiResult<{ oldIndex: number }>
  /** One step toward the back; a no-op on the back-most. */
  moveBackward(networkId: IdType, uuid: string): ApiResult<{ oldIndex: number }>
  /** Moves an annotation to the front of the given canvas. */
  moveToCanvas(
    networkId: IdType,
    uuid: string,
    canvas: AnnotationCanvas,
  ): ApiResult<{ oldCanvas: AnnotationCanvas; oldIndex: number }>
}

// ── Helpers ────────────────────────────────────────────────────────────────

const CODE_DEFS: ReadonlyMap<string, ApiErrorCodeDef> = new Map(
  Object.values(AnnotationCodes).map((def) => [def.code, def]),
)

/** The record's own entry: `__proto__`, `toString` and the like have none. */
const own = <T>(record: Readonly<Record<string, T>>, key: unknown) =>
  typeof key === 'string' && Object.prototype.hasOwnProperty.call(record, key)
    ? record[key]
    : undefined

/** A workspace network: a write has a summary to save `__Annotations` to. */
const hasSummary = (networkId: IdType): boolean =>
  own(useNetworkSummaryStore.getState().summaries, networkId) !== undefined

/**
 * A network has annotations to read once it has a summary, or once its
 * annotations were loaded directly (a Sub Network Viewer network).
 */
const networkExists = (networkId: IdType): boolean =>
  hasSummary(networkId) ||
  own(useAnnotationStore.getState().detached, networkId) === true

const CANVASES: readonly unknown[] = ['foreground', 'background']
const TYPES: readonly unknown[] = Object.values(AnnotationType)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// What is wrong with the shape of an argument, or undefined. A wrongly shaped
// argument is the caller's mistake (APP9); the model checks the values of a
// well-shaped one.

const uuidProblem = (uuid: unknown): string | undefined =>
  typeof uuid === 'string' ? undefined : 'uuid must be a string'

const inputProblem = (input: unknown): string | undefined => {
  if (!isRecord(input)) {
    return 'input must be an object'
  }
  if (input.uuid !== undefined && typeof input.uuid !== 'string') {
    return 'input.uuid must be a string'
  }
  return isRecord(input.fields) ? undefined : 'input.fields must be an object'
}

const patchProblem = (patch: unknown): string | undefined => {
  if (!isRecord(patch)) {
    return 'patch must be an object'
  }
  return patch.fields === undefined || isRecord(patch.fields)
    ? undefined
    : 'patch.fields must be an object'
}

const updateProblem = (update: unknown): string | undefined =>
  isRecord(update)
    ? (uuidProblem(update.uuid) ?? patchProblem(update.patch))
    : 'update must be an object'

/** The first problem among the entries of a batch argument. */
const eachProblem = (
  items: unknown,
  name: string,
  problem: (item: unknown) => string | undefined,
): string | undefined => {
  if (!Array.isArray(items)) {
    return `${name} must be an array`
  }
  for (const [index, item] of items.entries()) {
    const found = problem(item)
    if (found !== undefined) {
      return `${name}[${index}]: ${found}`
    }
  }
  return undefined
}

const invalidCanvas = (canvas: unknown): ApiResult<never> =>
  fail(
    AnnotationCodes.INVALID_CANVAS,
    `canvas ${String(canvas)} is not foreground or background`,
  )

/**
 * The first error diagnostic of a rejected change, as an ApiFailure. Only a
 * batch call names the input's index; a single-item call has one input.
 */
const toFailure = (
  result: AnnotationResult<unknown>,
  batch: boolean,
): ApiResult<never> => {
  const diagnostic =
    result.diagnostics.find((d) => d.severity === 'error') ??
    result.diagnostics[0]
  if (diagnostic === undefined) {
    return fail(AppCodes.OPERATION_FAILED, 'annotation change rejected')
  }
  const message =
    !batch || diagnostic.index === undefined
      ? diagnostic.message
      : `input ${diagnostic.index}: ${diagnostic.message}`
  const def = CODE_DEFS.get(diagnostic.code)
  return def === undefined
    ? fail(AppCodes.OPERATION_FAILED, message)
    : fail(def, message)
}

/**
 * Runs `body` on an existing network. A `problem` with the arguments is
 * APP9; anything thrown becomes APP3.
 */
const guarded = <T>(
  networkId: IdType,
  body: () => ApiResult<T>,
  problem?: string,
) => {
  try {
    if (!networkExists(networkId)) {
      return fail(AppCodes.NETWORK_NOT_FOUND, String(networkId))
    }
    if (problem !== undefined) {
      return fail(AppCodes.INVALID_INPUT, problem)
    }
    return body()
  } catch (e) {
    return fail(AppCodes.OPERATION_FAILED, String(e))
  }
}

/**
 * Runs a store change as one undo entry labelled `label` and maps its
 * result. A rejected or no-op change posts no entry. A network with a loaded
 * list and no summary is read-only.
 */
const change = <T, R>(
  networkId: IdType,
  label: AnnotationEditLabel,
  run: () => AnnotationResult<T>,
  map: (value: T) => R,
  problem?: string,
  batch = false,
): ApiResult<R> =>
  guarded(
    networkId,
    () => {
      if (!hasSummary(networkId)) {
        // The Sub Network Viewer reloads this list on every fetch and shows it
        // read-only. A write here would be dropped, after recording an undo
        // step and a modified flag for a network outside the workspace.
        return fail(
          AnnotationCodes.READ_ONLY,
          `network ${networkId} is a Sub Network Viewer network; its annotations are read-only`,
        )
      }
      const held: { result?: AnnotationResult<T> } = {}
      editAnnotations(networkId, label, () => {
        held.result = run()
        return held.result.ok
      })
      const result = held.result
      if (result === undefined) {
        return fail(AppCodes.OPERATION_FAILED, 'annotation change did not run')
      }
      return result.ok ? ok(map(result.value as T)) : toFailure(result, batch)
    },
    problem,
  )

const { Add, Modify, Remove, Reorder } = AnnotationEditLabel

const list = (networkId: IdType): readonly Annotation[] =>
  useAnnotationStore.getState().get(networkId)

const store = () => useAnnotationStore.getState()

const oldIndexOf = ({ oldIndex }: { oldIndex: number }) => ({ oldIndex })
const cascadedOf = ({ cascaded }: { cascaded: string[] }) => ({ cascaded })

// ── Implementation ─────────────────────────────────────────────────────────

export const annotationApi: AnnotationApi = {
  getAnnotation(networkId, uuid) {
    return guarded(
      networkId,
      () => {
        const annotation = getAnnotation(list(networkId), uuid)
        return annotation === undefined
          ? fail(AnnotationCodes.NOT_FOUND, `no annotation has uuid ${uuid}`)
          : ok(annotation)
      },
      uuidProblem(uuid),
    )
  },

  listAnnotations(networkId, options = {}) {
    return guarded(
      networkId,
      () => {
        const { canvas, type } = options
        if (canvas !== undefined && !CANVASES.includes(canvas)) {
          return invalidCanvas(canvas)
        }
        if (type !== undefined && !TYPES.includes(type)) {
          return fail(
            AnnotationCodes.UNKNOWN_TYPE,
            `type ${String(type)} is not one of ${TYPES.join(', ')}`,
          )
        }
        return ok(
          list(networkId).filter(
            (a) =>
              (canvas === undefined || a.canvas === canvas) &&
              (type === undefined || a.type === type),
          ),
        )
      },
      isRecord(options) ? undefined : 'options must be an object',
    )
  },

  getPaintOrder(networkId, canvas) {
    return guarded(networkId, () => {
      if (!CANVASES.includes(canvas)) {
        return invalidCanvas(canvas)
      }
      const annotations = list(networkId)
      return ok(paintOrder(annotations, canvas).map((i) => annotations[i].uuid))
    })
  },

  addAnnotation: (networkId, input) =>
    change(
      networkId,
      Add,
      () => store().add(networkId, input),
      (uuid) => ({ uuid }),
      inputProblem(input),
    ),

  addAnnotations: (networkId, inputs) =>
    change(
      networkId,
      Add,
      () => store().addMany(networkId, inputs),
      (uuids) => ({ uuids }),
      eachProblem(inputs, 'inputs', inputProblem),
      true,
    ),

  updateAnnotation: (networkId, uuid, patch) =>
    change(
      networkId,
      Modify,
      () => store().update(networkId, uuid, patch),
      (annotation) => annotation,
      uuidProblem(uuid) ?? patchProblem(patch),
    ),

  updateAnnotations: (networkId, updates) =>
    change(
      networkId,
      Modify,
      () => store().updateMany(networkId, updates),
      (annotations) => annotations,
      eachProblem(updates, 'updates', updateProblem),
      true,
    ),

  deleteAnnotation: (networkId, uuid) =>
    change(
      networkId,
      Remove,
      () => store().delete(networkId, uuid),
      cascadedOf,
      uuidProblem(uuid),
    ),

  deleteAnnotations: (networkId, uuids) =>
    change(
      networkId,
      Remove,
      () => store().deleteMany(networkId, uuids),
      cascadedOf,
      eachProblem(uuids, 'uuids', uuidProblem),
      true,
    ),

  reorderAnnotation: (networkId, uuid, newIndex) =>
    change(
      networkId,
      Reorder,
      () => store().reorder(networkId, uuid, newIndex),
      oldIndexOf,
      uuidProblem(uuid),
    ),

  moveToFront: (networkId, uuid) =>
    change(
      networkId,
      Reorder,
      () => store().moveToFront(networkId, uuid),
      oldIndexOf,
      uuidProblem(uuid),
    ),

  moveToBack: (networkId, uuid) =>
    change(
      networkId,
      Reorder,
      () => store().moveToBack(networkId, uuid),
      oldIndexOf,
      uuidProblem(uuid),
    ),

  moveForward: (networkId, uuid) =>
    change(
      networkId,
      Reorder,
      () => store().moveForward(networkId, uuid),
      oldIndexOf,
      uuidProblem(uuid),
    ),

  moveBackward: (networkId, uuid) =>
    change(
      networkId,
      Reorder,
      () => store().moveBackward(networkId, uuid),
      oldIndexOf,
      uuidProblem(uuid),
    ),

  moveToCanvas: (networkId, uuid, canvas) =>
    change(
      networkId,
      Reorder,
      () => store().moveToCanvas(networkId, uuid, canvas),
      ({ oldCanvas, oldIndex }) => ({ oldCanvas, oldIndex }),
      uuidProblem(uuid),
    ),
}
