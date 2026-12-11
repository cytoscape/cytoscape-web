import type {
  Annotation,
  AnnotationCanvas,
  AnnotationInput,
  AnnotationInputValue,
  AnnotationPatch,
  AnnotationResult,
  AnnotationStyle,
  AnnotationUpdate,
  CreatableAnnotationType,
} from '../AnnotationModel'
import type { IdType } from '../IdType'
import type { NetworkView } from '../ViewModel'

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
   * Annotate mode (once a toggle, now removed): a click
   * on an annotation selects it, a click elsewhere clears this.
   */
  readonly selected: Record<IdType, readonly string[]>
  /**
   * Create mode: the next canvas click places an annotation of this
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
  /**
   * The annotations Ctrl/⌘+C or X copied, for Ctrl/⌘+V. In memory only:
   * never persisted and never written to the system clipboard.
   */
  readonly clipboard: AnnotationClipboard | undefined
  /**
   * The style Copy Annotation Style took, for Paste Annotation Style (Desktop
   * `AnnotationClipboard.java:44-63`). In memory only.
   */
  readonly styleClipboard: AnnotationStyleClipboard | undefined
  /**
   * Non-persisted map per network from lower-cased arrow uuid to target node
   * id. Resolved lazily against `NetworkView` positions and set directly when
   * creating an arrow to a node, so `targetNode` follows node moves across
   * save and reload.
   */
  readonly arrowNodes: Record<IdType, Record<string, string>>
}

export interface AnnotationClipboard {
  /** The copied annotations, groups with their members, in list order. */
  readonly annotations: readonly Annotation[]
  /** The uuids that were selected; their copies are selected after a paste. */
  readonly selected: readonly string[]
  /**
   * Pastes so far per network; the next paste there moves by 15 × this.
   * A copy counts its own network once, so its first paste does not cover
   * the originals; a cut does not, as its originals are gone.
   */
  readonly pastes: Readonly<Record<IdType, number>>
  /**
   * The copied network and its copied arrows' target nodes, by lower-cased
   * arrow uuid, taken at copy time. A paste into that network binds each
   * copy to the same node (`setArrowNode`); elsewhere `targetNode` finds one.
   */
  readonly arrowNodes?: {
    readonly networkId: IdType
    readonly nodes: Readonly<Record<string, string>>
  }
}

export interface AnnotationStyleClipboard {
  /** The type the style was copied from. */
  readonly type: CreatableAnnotationType
  /**
   * Every style key of `type`. `undefined` is a key the source did not set
   * (no fill); a paste removes that field from the target.
   */
  readonly style: Readonly<Record<string, AnnotationInputValue | undefined>>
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
  /**
   * Undo and redo: replaces the whole list with the `__Annotations` value
   * given, with each node arrow at its node's centre in `view`, in one write.
   * `arrowNodes` is the arrow-uuid -> node-id map the snapshot was taken
   * with; it replaces the network's map. Without it the current map stays.
   */
  restore: (
    networkId: IdType,
    value: readonly string[],
    view: NetworkView | undefined,
    arrowNodes?: Readonly<Record<string, string>>,
  ) => AnnotationResult<void>
  setSelected: (networkId: IdType, uuids: readonly string[]) => void
  /** Enters create mode, or cancels it with `undefined`. */
  setCreating: (mode: AnnotationCreateMode | undefined) => void
  setLastStyle: (type: CreatableAnnotationType, style: AnnotationStyle) => void
  setPropertiesOpen: (open: boolean) => void
  /** Replaces the clipboard, or empties it with `undefined`. */
  setClipboard: (clipboard: AnnotationClipboard | undefined) => void
  /** Holds a style for Paste Annotation Style, or drops it with `undefined`. */
  setStyleClipboard: (clipboard: AnnotationStyleClipboard | undefined) => void
  /** Counts one paste into `networkId` for the next paste's offset. */
  notePaste: (networkId: IdType) => void
  /** Records the target node id for an arrow created against a node. */
  setArrowNode: (networkId: IdType, arrowUuid: string, nodeId: string) => void
  /**
   * Lazily resolves any unresolved node-target arrows for `networkId` against
   * `view` and returns the network's arrow-uuid -> node-id map.
   */
  resolveArrowNodes: (
    networkId: IdType,
    view: NetworkView | undefined,
  ) => Readonly<Record<string, string>>
  /**
   * Rewrites every node arrow's `targetNode` to its node's centre in `view`
   * and writes `__Annotations` back without posting an undo entry. When
   * `resolveFrom` is given, unresolved arrows are matched against it first
   * (e.g. the pre-move view before a position update).
   */
  retargetNodeArrows: (
    networkId: IdType,
    view: NetworkView | undefined,
    resolveFrom?: NetworkView,
  ) => void
  /** Drops a network's annotations from memory; the summary is untouched. */
  remove: (networkId: IdType) => void
  /** Drops every network's annotations from memory, as `remove` does for one. */
  removeAll: () => void
}

export type AnnotationStoreModel = AnnotationState & AnnotationActions
