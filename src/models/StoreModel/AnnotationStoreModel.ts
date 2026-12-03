import type {
  Annotation,
  AnnotationCanvas,
  AnnotationInput,
  AnnotationPatch,
  AnnotationResult,
  AnnotationStyle,
  AnnotationUpdate,
  CreatableAnnotationType,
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
  /**
   * Selected annotation uuids per network. Not persisted. There is no
   * Annotate mode (annotation design decision 7, reversed in Q-19): a click
   * on an annotation selects it, a click elsewhere clears this.
   */
  readonly selected: Record<IdType, readonly string[]>
  /**
   * Create mode (Q-18): the next canvas click places an annotation of this
   * type. An arrow's `source` is set once its first click lands on an
   * annotation. `undefined` when no create is pending.
   */
  readonly creating: AnnotationCreateMode | undefined
  /**
   * The style each type was last created or edited with; a new annotation
   * inherits it, as in Desktop (`AddAnnotationTask.java:96-101`). Not
   * persisted: Desktop keeps it for the session.
   */
  readonly lastStyles: Partial<Record<CreatableAnnotationType, AnnotationStyle>>
  /**
   * Whether the properties editor shows for the selected annotation.
   * `setSelected` resets it when the selection is not exactly one annotation.
   */
  readonly propertiesOpen: boolean
}

export interface AnnotationCreateMode {
  readonly type: CreatableAnnotationType
  /** An arrow's source annotation, once chosen. */
  readonly source?: string
  /**
   * An arrow's first click landed on no annotation it can start from; the
   * create hint says so until a click lands on one.
   */
  readonly missed?: boolean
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
  /**
   * Replaces the whole list with the `__Annotations` value given (an undo or
   * redo snapshot) and writes it back.
   */
  replace: (
    networkId: IdType,
    value: readonly string[],
  ) => AnnotationResult<void>
  setSelected: (networkId: IdType, uuids: readonly string[]) => void
  /** Enters create mode, or cancels it with `undefined`. */
  setCreating: (mode: AnnotationCreateMode | undefined) => void
  setLastStyle: (type: CreatableAnnotationType, style: AnnotationStyle) => void
  setPropertiesOpen: (open: boolean) => void
  /** Drops a network's annotations from memory; the summary is untouched. */
  remove: (networkId: IdType) => void
}

export type AnnotationStoreModel = AnnotationState & AnnotationActions
