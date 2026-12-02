import type {
  Annotation,
  AnnotationCanvas,
  AnnotationInput,
  AnnotationPatch,
  AnnotationResult,
  AnnotationUpdate,
} from '../AnnotationModel'
import type { IdType } from '../IdType'

export interface AnnotationState {
  /** Typed annotations per network, in `__Annotations` list order. */
  readonly annotations: Record<IdType, readonly Annotation[]>
  /**
   * The summary's `__Annotations` value each list was read from or last
   * written as. A different value means the summary changed elsewhere and
   * the list is read again.
   */
  readonly sources: Record<IdType, unknown>
  /** Networks with no summary whose annotations were loaded directly. */
  readonly detached: Record<IdType, true>
}

/**
 * Every change returns the model's `AnnotationResult` and, on success,
 * writes `__Annotations` back to the network summary.
 */
export interface AnnotationActions {
  /** The network's annotations, read from its summary when it changed. */
  get: (networkId: IdType) => readonly Annotation[]
  /** Loads annotations for a network with no summary (an HCX subnetwork). */
  load: (networkId: IdType, value: unknown) => void
  add: (networkId: IdType, input: AnnotationInput) => AnnotationResult<string>
  addMany: (
    networkId: IdType,
    inputs: readonly AnnotationInput[],
  ) => AnnotationResult<string[]>
  update: (
    networkId: IdType,
    uuid: string,
    patch: AnnotationPatch,
  ) => AnnotationResult<Annotation>
  /** Every update or none; errors carry the update's index. */
  updateMany: (
    networkId: IdType,
    updates: readonly AnnotationUpdate[],
  ) => AnnotationResult<Annotation[]>
  delete: (
    networkId: IdType,
    uuid: string,
  ) => AnnotationResult<{ cascaded: string[] }>
  deleteMany: (
    networkId: IdType,
    uuids: readonly string[],
  ) => AnnotationResult<{ cascaded: string[] }>
  reorder: (
    networkId: IdType,
    uuid: string,
    newIndex: number,
  ) => AnnotationResult<{ oldIndex: number }>
  moveToFront: (
    networkId: IdType,
    uuid: string,
  ) => AnnotationResult<{ oldIndex: number }>
  moveToBack: (
    networkId: IdType,
    uuid: string,
  ) => AnnotationResult<{ oldIndex: number }>
  moveForward: (
    networkId: IdType,
    uuid: string,
  ) => AnnotationResult<{ oldIndex: number }>
  moveBackward: (
    networkId: IdType,
    uuid: string,
  ) => AnnotationResult<{ oldIndex: number }>
  moveToCanvas: (
    networkId: IdType,
    uuid: string,
    canvas: AnnotationCanvas,
  ) => AnnotationResult<{ oldCanvas: AnnotationCanvas; oldIndex: number }>
  /** Drops a network's annotations from memory; the summary is untouched. */
  remove: (networkId: IdType) => void
}

export type AnnotationStoreModel = AnnotationState & AnnotationActions
