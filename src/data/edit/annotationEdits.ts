// Canvas edits of annotations. Each command is one undo entry,
// `SET_ANNOTATIONS`. Desktop snapshots the whole list before and after
// (`AnnotationEdit.java:25-48`); the entry here holds two patches between
// those lists (`diffAnnotationStrings`), so an unchanged annotation, or an
// unchanged field such as an image's `data:` URL, is not stored again. Plain
// functions over the stores, with no React.

import { coreAmendLastEdit, corePostEdit } from '../../app-api/core/undo'
import { logStore } from '../../debug'
import {
  type Annotation,
  ANNOTATIONS_KEY,
  type AnnotationCanvas,
  type AnnotationDiagnostic,
  type AnnotationInputValue,
  type AnnotationListPatch,
  type AnnotationResult,
  ANNOTATION_TYPE_LABELS,
  AnnotationType,
  type AnnotationUpdate,
  applyAnnotationPatch,
  cloneAnnotations,
  type CreatableAnnotationType,
  CREATABLE_TYPES,
  diffAnnotationStrings,
  getAnnotation,
  groupParents,
  legacyGradientPatch,
  memberUuidsOf,
  type NewAnnotation,
  newAnnotationInput,
  nodeTargetOf,
  paintOrder,
  serializeAnnotations,
  STYLE_KEYS,
  styleOf,
} from '../../models/AnnotationModel'
import type { IdType } from '../../models/IdType'
import { MessageSeverity } from '../../models/MessageModel'
import type { NetworkProperty } from '../../models/NetworkSummaryModel'
import type { AnnotationStyleClipboard } from '../../models/StoreModel/AnnotationStoreModel'
import { UndoCommandType } from '../../models/StoreModel/UndoStoreModel'
import type { NetworkView } from '../../models/ViewModel'
import { useAnnotationStore } from '../hooks/stores/AnnotationStore'
import { useMessageStore } from '../hooks/stores/MessageStore'
import { useNetworkSummaryStore } from '../hooks/stores/NetworkSummaryStore'
import { useUndoStore } from '../hooks/stores/UndoStore'
import { useViewModelStore } from '../hooks/stores/ViewModelStore'

/**
 * Undo labels. Where Desktop posts an undo edit, the label is Desktop's, so
 * the Edit menu reads the same in both apps.
 */
export const AnnotationEditLabel = {
  Move: 'Move Annotation(s)',
  Resize: 'Resize Annotation',
  Rotate: 'Rotate Annotation',
  Reorder: 'Reorder Annotations',
  Remove: 'Remove Annotation(s)',
  // Desktop's Appearance tab posts no undo step; cw5
  // records each committed property change, so undo never skips one.
  Modify: 'Modify Annotation',
  Group: 'Group Annotations',
  Ungroup: 'Ungroup Annotations',
  // Not in Desktop's list: its tree rename posts no undo edit (unverified).
  Rename: 'Rename Annotation',
  // Desktop has no annotation copy, cut or paste.
  Cut: 'Cut Annotation(s)',
  Paste: 'Paste Annotation(s)',
  // Desktop says "Duplicate Selected Annotations"; this matches Paste.
  Duplicate: 'Duplicate Annotation(s)',
  // App API adds (`annotationApi.addAnnotation(s)`); Desktop has no API.
  Add: 'Add Annotation(s)',
} as const

/** How far each repeated paste into one network moves the copies. */
export const PASTE_OFFSET = 15

/** Desktop's create label, "Create <Type> Annotation". */
export type CreateAnnotationLabel = `Create ${string} Annotation`

export type AnnotationEditLabel =
  | (typeof AnnotationEditLabel)[keyof typeof AnnotationEditLabel]
  | CreateAnnotationLabel

export const createAnnotationLabel = (
  type: CreatableAnnotationType,
): CreateAnnotationLabel => `Create ${ANNOTATION_TYPE_LABELS[type]} Annotation`

const sameStrings = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((s, i) => s === b[i])

/** Hears why the store refused an edit. */
export type OnAnnotationRejected = (
  diagnostics: readonly AnnotationDiagnostic[],
) => void

/** The default `onRejected`: an error message naming the edit and why. */
const reportRejected =
  (label: AnnotationEditLabel): OnAnnotationRejected =>
  (diagnostics) =>
    useMessageStore.getState().addMessage({
      message: `Could not ${label.toLowerCase()}: ${diagnostics
        .map((d) => d.message)
        .join('; ')}`,
      severity: MessageSeverity.ERROR,
      duration: 6000,
    })

/**
 * The diagnostics of the first store write `succeeded` saw rejected during
 * the running `editAnnotations` change.
 */
let rejection: readonly AnnotationDiagnostic[] | undefined

/**
 * One side of a `SET_ANNOTATIONS` entry: the `__Annotations` list and the
 * node each node arrow in it follows, by lower-cased arrow uuid.
 */
interface AnnotationSnapshot {
  readonly strings: string[]
  readonly arrowNodes: Record<string, string>
}

const snapshotOf = (networkId: IdType): AnnotationSnapshot => {
  const list = useAnnotationStore.getState().get(networkId)
  return {
    strings: serializeAnnotations(list),
    arrowNodes: arrowNodesOf(networkId, list),
  }
}

interface AnnotationEntry {
  readonly networkId: IdType
  readonly label: AnnotationEditLabel
  readonly before: AnnotationSnapshot
  readonly after: AnnotationSnapshot
}

/**
 * While an `editAnnotations` change runs: the entries of the edits made
 * inside it. The store notifies its listeners during the write, so an
 * `annotation:changed` listener that writes an annotation runs a whole edit
 * before the outer one returns. Its entry waits here and is posted after the
 * outer entry, in the order the changes happened.
 */
let inner: AnnotationEntry[] | undefined

const record = (entry: AnnotationEntry): void => {
  if (inner !== undefined) {
    inner.push(entry)
    return
  }
  // Each side holds a patch from the other side's list (never two whole
  // lists) and the arrow-to-node map of its own side.
  corePostEdit(
    entry.networkId,
    UndoCommandType.SET_ANNOTATIONS,
    entry.label,
    [
      entry.networkId,
      diffAnnotationStrings(entry.after.strings, entry.before.strings),
      entry.before.arrowNodes,
    ],
    [
      entry.networkId,
      diffAnnotationStrings(entry.before.strings, entry.after.strings),
      entry.after.arrowNodes,
    ],
  )
  logStore.info(`[editAnnotations]: ${entry.label} on ${entry.networkId}`)
}

/**
 * Runs `change` against the store and records one undo entry when the list
 * changed. A change that fails part way puts the list back as it was. When a
 * store write inside `change` was rejected (checked with `succeeded`),
 * `onRejected` hears why; by default the user gets an error message.
 *
 * An edit that a listener makes during `change` gets its own entry. The
 * writes of `change` around it get one entry each: before the first listener
 * edit, between two of them, and after the last. The entries of a network
 * are then consecutive, so each patch fits the list it replays on.
 */
export const editAnnotations = (
  networkId: IdType,
  label: AnnotationEditLabel,
  change: () => boolean,
  onRejected?: OnAnnotationRejected,
): boolean => runEdit(networkId, label, change, onRejected).changed

/**
 * `editAnnotations`, also returning how many entries it recorded for
 * `networkId`: its own and those of listener edits.
 */
const runEdit = (
  networkId: IdType,
  label: AnnotationEditLabel,
  change: () => boolean,
  onRejected: OnAnnotationRejected = reportRejected(label),
): { changed: boolean; entries: number } => {
  const before = snapshotOf(networkId)
  const outer = rejection
  const outerInner = inner
  rejection = undefined
  inner = []
  let ok: boolean
  let rejected: readonly AnnotationDiagnostic[] | undefined
  let nested: AnnotationEntry[]
  try {
    ok = change()
  } finally {
    rejected = rejection
    rejection = outer
    nested = inner ?? []
    inner = outerInner
  }
  const after = snapshotOf(networkId)
  if (!ok) {
    if (!sameStrings(before.strings, after.strings)) {
      // Takes the nested edits of this network back with it.
      useAnnotationStore.getState().replace(networkId, before.strings)
    }
    nested.filter((e) => e.networkId !== networkId).forEach(record)
    if (rejected !== undefined) onRejected(rejected)
    return { changed: false, entries: 0 }
  }
  // `at` walks this network's list from `before` to `after`. Where a nested
  // edit starts on another list than `at`, `change` wrote in between.
  let at = before
  let changed = false
  let entries = 0
  const own = (to: AnnotationSnapshot): void => {
    if (sameStrings(at.strings, to.strings)) return
    record({ networkId, label, before: at, after: to })
    changed = true
    entries += 1
  }
  for (const entry of nested) {
    if (entry.networkId === networkId) {
      own(entry.before)
      at = entry.after
      entries += 1
    }
    record(entry)
  }
  own(after)
  return { changed, entries }
}

/**
 * Runs `run` outside any `editAnnotations` change and returns the entries of
 * the listener edits made during it, unposted. The caller records them.
 */
const holdingNested = (run: () => void): AnnotationEntry[] => {
  const outerInner = inner
  inner = []
  try {
    run()
    return inner ?? []
  } finally {
    inner = outerInner
  }
}

/**
 * Whether a store write inside an `editAnnotations` change went through. A
 * rejected one is kept for that call's `onRejected`.
 */
const succeeded = (result: AnnotationResult<unknown>): boolean => {
  if (!result.ok) {
    logStore.warn('[editAnnotations]: rejected', result.diagnostics)
    rejection ??= result.diagnostics
  }
  return result.ok
}

/**
 * Applies field updates (a move, resize or rotate) as one undo entry.
 * `onRejected` hears why the store refused the batch; by default the user
 * gets an error message.
 */
export const applyAnnotationUpdates = (
  networkId: IdType,
  label: AnnotationEditLabel,
  updates: readonly AnnotationUpdate[],
  onRejected?: OnAnnotationRejected,
): boolean =>
  updates.length > 0 &&
  editAnnotations(
    networkId,
    label,
    () =>
      succeeded(useAnnotationStore.getState().updateMany(networkId, updates)),
    onRejected,
  )

/** A nudge later than this after the last one starts a new undo entry. */
export const NUDGE_MERGE_MS = 1000

/**
 * The last nudge: the annotations it moved, when, and the undo stack it left
 * behind. The stores replace a network's `undoStack` array on every post,
 * undo and redo, so finding the same array again means nothing else touched
 * that stack since.
 */
let nudgeBurst:
  | { networkId: IdType; undoStack: unknown; uuids: string; at: number }
  | undefined

const undoStackOf = (networkId: IdType): unknown =>
  useUndoStore.getState().undoRedoStacks[networkId]?.undoStack

/**
 * Applies an arrow-key nudge. A burst of nudges is one "Move Annotation(s)"
 * entry (Desktop merges them too): the first posts it, each later one moves
 * its redo side, so one undo returns to where the burst started. A nudge
 * continues the burst when it moves the same annotations, comes within
 * `NUDGE_MERGE_MS` of the last nudge, and no other edit, undo or redo
 * touched the network in between. An `annotation:changed` listener that
 * writes during a nudge is such an edit: its entry goes above the move, and
 * the next nudge starts a new one.
 */
export const nudgeAnnotations = (
  networkId: IdType,
  updates: readonly AnnotationUpdate[],
): boolean => {
  const current = undoStackOf(networkId)
  const uuids = updates
    .map((u) => u.uuid.toLowerCase())
    .sort()
    .join(',')
  const at = Date.now()
  // Inside another edit (a listener nudging) entries wait to be posted, so
  // the stack's newest entry is not this burst's.
  const merge =
    inner === undefined &&
    nudgeBurst !== undefined &&
    nudgeBurst.networkId === networkId &&
    current !== undefined &&
    nudgeBurst.undoStack === current &&
    nudgeBurst.uuids === uuids &&
    at - nudgeBurst.at <= NUDGE_MERGE_MS
  if (!merge) {
    if (updates.length === 0) return false
    const { changed, entries } = runEdit(
      networkId,
      AnnotationEditLabel.Move,
      () =>
        succeeded(useAnnotationStore.getState().updateMany(networkId, updates)),
    )
    if (changed) {
      // Only a move that is the stack's newest entry takes the next nudge.
      nudgeBurst =
        entries === 1 && inner === undefined
          ? { networkId, undoStack: undoStackOf(networkId), uuids, at }
          : undefined
    }
    return changed
  }
  if (updates.length === 0) return false
  const store = useAnnotationStore.getState()
  const before = serializeAnnotations(store.get(networkId))
  const held: { result?: AnnotationResult<unknown> } = {}
  // A listener edit made during the write waits, so the stack's newest entry
  // is still the burst's move when it is amended below.
  const nested = holdingNested(() => {
    held.result = store.updateMany(networkId, updates)
  })
  const result = held.result
  if (result === undefined || !result.ok) {
    const diagnostics = result?.diagnostics ?? []
    logStore.warn('[nudgeAnnotations]: rejected', diagnostics)
    const after = serializeAnnotations(
      useAnnotationStore.getState().get(networkId),
    )
    if (!sameStrings(before, after)) {
      // Takes the listener edits of this network back with it.
      useAnnotationStore.getState().replace(networkId, before)
    }
    nested.filter((e) => e.networkId !== networkId).forEach(record)
    reportRejected(AnnotationEditLabel.Move)(diagnostics)
    return false
  }
  // The nudge ends where the first listener edit of this network began.
  const now =
    nested.find((e) => e.networkId === networkId)?.before ??
    snapshotOf(networkId)
  const moved = !sameStrings(before, now.strings)
  try {
    if (moved) {
      // The entry's undo patch applies to the list the last nudge left. Read
      // the burst's start through it, then patch between that and the new
      // list. The undo side keeps the arrow-to-node map the burst started
      // with.
      const entry = useUndoStore
        .getState()
        .undoRedoStacks[networkId]?.undoStack.at(-1)
      const start =
        entry === undefined
          ? before
          : listFromRecorded(entry.undoParams[1], before)
      coreAmendLastEdit(
        networkId,
        [networkId, diffAnnotationStrings(start, now.strings), now.arrowNodes],
        [
          networkId,
          diffAnnotationStrings(now.strings, start),
          entry?.undoParams[2] ?? now.arrowNodes,
        ],
      )
      nudgeBurst = { networkId, undoStack: undoStackOf(networkId), uuids, at }
      logStore.info(`[nudgeAnnotations]: merged into the move on ${networkId}`)
    }
  } finally {
    // A listener entry on this network replaces the stack array, which ends
    // the burst.
    nested.forEach(record)
  }
  return moved
}

/** Keeps `annotation`'s style for the next one of its type. */
const rememberStyle = (annotation: Annotation | undefined): void => {
  const type = annotation?.type
  if (
    annotation !== undefined &&
    (CREATABLE_TYPES as readonly string[]).includes(type as string)
  ) {
    useAnnotationStore
      .getState()
      .setLastStyle(type as CreatableAnnotationType, styleOf(annotation))
  }
}

/**
 * Creates one annotation as one undo entry, "Create <Type> Annotation". It
 * takes the type's last-used style under any style `spec` gives. Then, as
 * in Desktop (`AddAnnotationTask.java:123-133`), the new annotation is the
 * selection and the properties editor opens. Returns
 * its uuid, or `undefined` when the write was rejected.
 */
export const createAnnotation = (
  networkId: IdType,
  spec: NewAnnotation,
): string | undefined => {
  const style = {
    ...useAnnotationStore.getState().lastStyles[spec.type],
    ...spec.style,
  }
  let uuid: string | undefined
  const done = editAnnotations(
    networkId,
    createAnnotationLabel(spec.type),
    () => {
      const store = useAnnotationStore.getState()
      const input = newAnnotationInput(store.get(networkId), { ...spec, style })
      const result = store.add(networkId, input)
      uuid = result.value
      return succeeded(result)
    },
  )
  if (!done || uuid === undefined) {
    return undefined
  }
  const store = useAnnotationStore.getState()
  if (spec.type === 'Arrow' && spec.target.kind === 'node') {
    store.setArrowNode(networkId, uuid, spec.target.nodeId)
  }
  rememberStyle(getAnnotation(store.get(networkId), uuid))
  store.setSelected(networkId, [uuid])
  store.setPropertiesOpen(true)
  return uuid
}

/** Text types are named by their first non-blank line. */
const firstLine = (text: string): string =>
  text.split('\\n').find((line) => line.trim() !== '') ?? text

/**
 * Writes an annotation's text as one "Modify Annotation" undo entry. `text`
 * joins lines with the two characters `\n`, as Desktop does. A name that
 * follows the text keeps following it (Desktop
 * `TextAnnotationImpl.java:128-136`).
 */
export const setAnnotationText = (
  networkId: IdType,
  uuid: string,
  text: string,
): boolean => {
  const annotation = getAnnotation(
    useAnnotationStore.getState().get(networkId),
    uuid,
  )
  if (annotation === undefined) {
    return false
  }
  const before = String(annotation.fields['text'] ?? '')
  const name = String(annotation.fields['name'] ?? '')
  const follows = name === firstLine(before) || name === ''
  return modifyAnnotation(
    networkId,
    uuid,
    follows ? { text, name: firstLine(text) } : { text },
  )
}

/**
 * Writes one annotation's changed properties as one undo entry, "Modify
 * Annotation", and keeps its style for the next one of its type. A value of
 * `undefined` removes the field (no fill).
 */
export const modifyAnnotation = (
  networkId: IdType,
  uuid: string,
  fields: Readonly<Record<string, AnnotationInputValue | undefined>>,
): boolean => {
  const done = applyAnnotationUpdates(networkId, AnnotationEditLabel.Modify, [
    { uuid, patch: { fields } },
  ])
  if (done) {
    rememberStyle(
      getAnnotation(useAnnotationStore.getState().get(networkId), uuid),
    )
  }
  return done
}

/**
 * Writes the same `fields` to several annotations as one "Modify Annotation"
 * undo entry, the properties panel's multi-selection edit. A pre-3.8
 * gradient on any target is rewritten as `lingrad(...)` first, as the
 * single-annotation panel does. The style is kept once per type. A batch
 * the store rejects writes nothing and tells the user why.
 */
export const modifyAnnotations = (
  networkId: IdType,
  uuids: readonly string[],
  fields: Readonly<Record<string, AnnotationInputValue | undefined>>,
): boolean => {
  const list = useAnnotationStore.getState().get(networkId)
  const updates: AnnotationUpdate[] = uuids.map((uuid) => {
    const legacy = legacyGradientPatch(getAnnotation(list, uuid)?.fields ?? {})
    return {
      uuid,
      patch: {
        fields: legacy === undefined ? fields : { ...legacy, ...fields },
      },
    }
  })
  const done = applyAnnotationUpdates(
    networkId,
    AnnotationEditLabel.Modify,
    updates,
    (diagnostics) =>
      useMessageStore.getState().addMessage({
        message: `Could not modify ${uuids.length} annotations: ${diagnostics
          .map((d) => d.message)
          .join('; ')}`,
        severity: MessageSeverity.ERROR,
        duration: 6000,
      }),
  )
  if (done) {
    const after = useAnnotationStore.getState().get(networkId)
    const remembered = new Set<string>()
    for (const uuid of uuids) {
      const annotation = getAnnotation(after, uuid)
      if (annotation !== undefined && !remembered.has(annotation.type)) {
        remembered.add(annotation.type)
        rememberStyle(annotation)
      }
    }
  }
  return done
}

/** The selected uuids that still name an annotation of the network. */
const selectedOf = (networkId: IdType): Annotation[] => {
  const store = useAnnotationStore.getState()
  const wanted = new Set(
    (store.selected[networkId] ?? []).map((u) => u.toLowerCase()),
  )
  return store.get(networkId).filter((a) => wanted.has(a.uuid.toLowerCase()))
}

/** `annotations` and every member of a group among them, recursively. */
const withGroupMembers = (
  list: readonly Annotation[],
  annotations: readonly Annotation[],
): string[] => {
  const byUuid = new Map(list.map((a) => [a.uuid.toLowerCase(), a]))
  const out = new Map<string, string>()
  const visit = (a: Annotation | undefined): void => {
    if (a === undefined || out.has(a.uuid.toLowerCase())) return
    out.set(a.uuid.toLowerCase(), a.uuid)
    if (a.type === AnnotationType.Group) {
      String(a.fields['memberUUIDs'] ?? '')
        .split(',')
        .forEach((m) => visit(byUuid.get(m.trim().toLowerCase())))
    }
  }
  annotations.forEach(visit)
  return [...out.values()]
}

/**
 * Deletes the selected annotations, a group with its members (Desktop
 * `GroupAnnotationImpl.java:114-126`), and the arrows that point from or to
 * them, as one undo entry, and clears the selection. Returns whether an
 * annotation was selected: when one was, the Delete press is spent here even
 * if the write is rejected, and the selection stays.
 */
export const deleteSelectedAnnotations = (networkId: IdType): boolean => {
  const selected = selectedOf(networkId)
  if (selected.length === 0) {
    return false
  }
  const list = useAnnotationStore.getState().get(networkId)
  const uuids = withGroupMembers(list, selected)
  const done = editAnnotations(networkId, AnnotationEditLabel.Remove, () =>
    succeeded(useAnnotationStore.getState().deleteMany(networkId, uuids)),
  )
  if (done) {
    useAnnotationStore.getState().setSelected(networkId, [])
  }
  return true
}

/**
 * Copies the selected annotations, each selected group with its members, to
 * the in-memory annotation clipboard. `pastesHere` is how many pastes the
 * network already counts. Returns the copied uuids, or `undefined` when no
 * annotation is selected.
 */
const copyToClipboard = (
  networkId: IdType,
  pastesHere: number,
): string[] | undefined => {
  const selected = selectedOf(networkId)
  if (selected.length === 0) {
    return undefined
  }
  const list = useAnnotationStore.getState().get(networkId)
  const uuids = withGroupMembers(list, selected)
  const copied = new Set(uuids)
  const annotations = list.filter((a) => copied.has(a.uuid))
  useAnnotationStore.getState().setClipboard({
    annotations,
    selected: selected.map((a) => a.uuid),
    pastes: pastesHere > 0 ? { [networkId]: pastesHere } : {},
    arrowNodes: { networkId, nodes: arrowNodesOf(networkId, annotations) },
  })
  return uuids
}

/** The view node-arrow bindings resolve against: the first non-circle one. */
const nodeViewOf = (networkId: IdType): NetworkView | undefined => {
  const views = useViewModelStore.getState().viewModels[networkId]
  return views?.find((v) => v.type !== 'circlePacking') ?? views?.[0]
}

/**
 * The target node of each node arrow in `list`, by lower-cased uuid,
 * resolving any not yet bound against the network's view.
 */
const arrowNodesOf = (
  networkId: IdType,
  list: readonly Annotation[],
): Record<string, string> => {
  if (!list.some((a) => nodeTargetOf(a) !== undefined)) return {}
  const bound = useAnnotationStore
    .getState()
    .resolveArrowNodes(networkId, nodeViewOf(networkId))
  const nodes: Record<string, string> = {}
  for (const a of list) {
    const key = lower(a.uuid)
    if (nodeTargetOf(a) !== undefined && bound[key] !== undefined) {
      nodes[key] = bound[key]
    }
  }
  return nodes
}

/** Binds each copy of a node arrow to the node its original was bound to. */
const bindArrowCopies = (
  networkId: IdType,
  nodes: Readonly<Record<string, string>>,
  copies: ReadonlyMap<string, string>,
): void => {
  const store = useAnnotationStore.getState()
  for (const [original, nodeId] of Object.entries(nodes)) {
    const copy = copies.get(original)
    if (copy !== undefined) store.setArrowNode(networkId, copy, nodeId)
  }
}

/**
 * Copies the selected annotations to the annotation clipboard. The first
 * paste into the same network lands one offset away from them. Returns
 * whether an annotation was selected.
 */
export const copySelectedAnnotations = (networkId: IdType): boolean =>
  copyToClipboard(networkId, 1) !== undefined

/**
 * Copies the selected annotations to the annotation clipboard, then removes
 * them as one "Cut Annotation(s)" undo entry, as Delete does. Returns whether
 * an annotation was selected.
 */
export const cutSelectedAnnotations = (networkId: IdType): boolean => {
  const uuids = copyToClipboard(networkId, 0)
  if (uuids === undefined) {
    return false
  }
  const done = editAnnotations(networkId, AnnotationEditLabel.Cut, () =>
    succeeded(useAnnotationStore.getState().deleteMany(networkId, uuids)),
  )
  if (done) {
    useAnnotationStore.getState().setSelected(networkId, [])
  }
  return true
}

/**
 * Adds copies of the clipboard's annotations to the network as one "Paste
 * Annotation(s)" undo entry and selects the copies of the ones that were
 * selected. Each repeated paste into one network moves `PASTE_OFFSET`
 * further. Returns whether the clipboard held annotations.
 */
export const pasteAnnotations = (networkId: IdType): boolean => {
  const clipboard = useAnnotationStore.getState().clipboard
  if (clipboard === undefined || clipboard.annotations.length === 0) {
    return false
  }
  const step = PASTE_OFFSET * (clipboard.pastes[networkId] ?? 0)
  let uuids: ReadonlyMap<string, string> = new Map()
  const done = editAnnotations(networkId, AnnotationEditLabel.Paste, () => {
    const store = useAnnotationStore.getState()
    const cloned = cloneAnnotations(
      clipboard.annotations,
      { x: step, y: step },
      store.get(networkId),
    )
    uuids = cloned.uuids
    return succeeded(store.addMany(networkId, cloned.inputs))
  })
  if (done) {
    if (clipboard.arrowNodes?.networkId === networkId) {
      bindArrowCopies(networkId, clipboard.arrowNodes.nodes, uuids)
    }
    const store = useAnnotationStore.getState()
    store.notePaste(networkId)
    store.setSelected(
      networkId,
      clipboard.selected
        .map((uuid) => uuids.get(lower(uuid)))
        .filter((uuid): uuid is string => uuid !== undefined),
    )
  }
  return true
}

/**
 * Adds copies of the selected annotations, each selected group with its
 * members, `PASTE_OFFSET` right and down, in front on their canvases, as one
 * "Duplicate Annotation(s)" undo entry, and selects the copies of the selected
 * ones (Desktop `DuplicateAnnotationsTask.java:49-150`). An arrow is copied
 * only with its source. The clipboard is untouched. Returns whether an
 * annotation was selected.
 */
export const duplicateSelectedAnnotations = (networkId: IdType): boolean => {
  const selected = selectedOf(networkId)
  if (selected.length === 0) {
    return false
  }
  const list = useAnnotationStore.getState().get(networkId)
  const copied = new Set(withGroupMembers(list, selected))
  const originals = list.filter((a) => copied.has(a.uuid))
  const nodes = arrowNodesOf(networkId, originals)
  let uuids: ReadonlyMap<string, string> = new Map()
  const done = editAnnotations(networkId, AnnotationEditLabel.Duplicate, () => {
    const store = useAnnotationStore.getState()
    const cloned = cloneAnnotations(
      originals,
      { x: PASTE_OFFSET, y: PASTE_OFFSET },
      store.get(networkId),
    )
    uuids = cloned.uuids
    return succeeded(store.addMany(networkId, cloned.inputs))
  })
  if (done) {
    bindArrowCopies(networkId, nodes, uuids)
    useAnnotationStore.getState().setSelected(
      networkId,
      selected
        .map((a) => uuids.get(lower(a.uuid)))
        .filter((uuid): uuid is string => uuid !== undefined),
    )
  }
  return true
}

const creatableType = (
  annotation: Annotation,
): CreatableAnnotationType | undefined =>
  (CREATABLE_TYPES as readonly string[]).includes(annotation.type)
    ? (annotation.type as CreatableAnnotationType)
    : undefined

/**
 * The fields a paste of `held` writes to `annotation`: the held style's keys
 * that are also style keys of the target's type. Empty when none are, as for
 * an arrow style on a shape.
 */
export const pastedStyleFor = (
  held: AnnotationStyleClipboard,
  annotation: Annotation,
): Record<string, AnnotationInputValue | undefined> => {
  const type = creatableType(annotation)
  if (type === undefined) {
    return {}
  }
  const fields: Record<string, AnnotationInputValue | undefined> = {}
  for (const key of STYLE_KEYS[type]) {
    if (Object.prototype.hasOwnProperty.call(held.style, key)) {
      fields[key] = held.style[key]
    }
  }
  return fields
}

/** Whether the held style applies to at least one of `selected`. */
export const canPasteStyleOnto = (
  held: AnnotationStyleClipboard | undefined,
  selected: readonly Annotation[],
): boolean =>
  held !== undefined &&
  selected.some((a) => Object.keys(pastedStyleFor(held, a)).length > 0)

/** Whether Paste Annotation Style would change a selected annotation. */
export const canPasteAnnotationStyle = (networkId: IdType): boolean =>
  canPasteStyleOnto(
    useAnnotationStore.getState().styleClipboard,
    selectedOf(networkId),
  )

/**
 * Holds the style of the one selected annotation for Paste Annotation Style
 * (Desktop `AnnotationClipboard.java:44-63`). Every style key of its type is
 * held, unset ones as `undefined`. Returns whether exactly one creatable
 * annotation was selected.
 */
export const copySelectedAnnotationStyle = (networkId: IdType): boolean => {
  const selected = selectedOf(networkId)
  const source = selected.length === 1 ? selected[0] : undefined
  const type = source === undefined ? undefined : creatableType(source)
  if (source === undefined || type === undefined) {
    return false
  }
  const set = styleOf(source)
  const style: Record<string, AnnotationInputValue | undefined> = {}
  for (const key of STYLE_KEYS[type]) {
    style[key] = set[key]
  }
  useAnnotationStore.getState().setStyleClipboard({ type, style })
  return true
}

/**
 * Writes the held style to every selected annotation it applies to, as one
 * "Modify Annotation" undo entry. Each target takes only its type's style
 * keys; position, size, name, text, URL and arrow ends stay. Returns whether
 * an annotation changed.
 */
export const pasteAnnotationStyle = (networkId: IdType): boolean => {
  const held = useAnnotationStore.getState().styleClipboard
  if (held === undefined) {
    return false
  }
  const updates: AnnotationUpdate[] = []
  for (const a of selectedOf(networkId)) {
    const fields = pastedStyleFor(held, a)
    if (Object.keys(fields).length > 0) {
      updates.push({ uuid: a.uuid, patch: { fields } })
    }
  }
  return applyAnnotationUpdates(networkId, AnnotationEditLabel.Modify, updates)
}

/** Position of each annotation in its canvas's paint order, back to front. */
const paintRank = (list: readonly Annotation[]): Map<string, number> => {
  const rank = new Map<string, number>()
  for (const canvas of ['background', 'foreground'] as const) {
    paintOrder(list, canvas).forEach((index, position) =>
      rank.set(list[index].uuid, position),
    )
  }
  return rank
}

/**
 * The annotations an order command moves: the selection with each selected
 * group's members. A group paints nothing, so it is left out.
 */
export const paintedTargetsOf = (
  list: readonly Annotation[],
  selected: readonly Annotation[],
): Annotation[] => {
  const targets = new Set(withGroupMembers(list, selected))
  return list.filter(
    (a) => targets.has(a.uuid) && a.type !== AnnotationType.Group,
  )
}

const paintedTargets = (networkId: IdType): Annotation[] =>
  paintedTargetsOf(
    useAnnotationStore.getState().get(networkId),
    selectedOf(networkId),
  )

export type ReorderKind = 'front' | 'back' | 'forward' | 'backward'

/**
 * Moves the selected annotations to the front or back of their canvas, or one
 * step, as one undo entry. A selected group moves its members. Each keeps its
 * order relative to the others; one step stops at the canvas edge, and one
 * stopped there stops the selected ones behind it. With `canvas`, only the
 * selected annotations on that canvas move (the panel's per-layer buttons).
 */
export const reorderSelectedAnnotations = (
  networkId: IdType,
  kind: ReorderKind,
  canvas?: AnnotationCanvas,
): boolean => {
  const targets = paintedTargets(networkId).filter(
    (a) => canvas === undefined || a.canvas === canvas,
  )
  if (targets.length === 0) {
    return false
  }
  const rank = paintRank(useAnnotationStore.getState().get(networkId))
  // Front: back-most first, so the last moved, the front-most, ends in front.
  // Forward: front-most first, so each steps into the gap ahead. Back and
  // backward mirror them.
  const backFirst = kind === 'front' || kind === 'backward'
  const ordered = [...targets].sort((a, b) => {
    const d = (rank.get(a.uuid) ?? 0) - (rank.get(b.uuid) ?? 0)
    return backFirst ? d : -d
  })
  const moving = new Set(targets.map((a) => a.uuid))
  /** Whether a one-step move of `uuid` would pass a selected annotation. */
  const blocked = (uuid: string, step: 1 | -1): boolean => {
    const list = useAnnotationStore.getState().get(networkId)
    const index = list.findIndex((a) => a.uuid === uuid)
    const order = paintOrder(list, list[index].canvas)
    const next = order[order.indexOf(index) + step]
    return next === undefined || moving.has(list[next].uuid)
  }
  return editAnnotations(networkId, AnnotationEditLabel.Reorder, () =>
    ordered.every((a) => {
      const store = useAnnotationStore.getState()
      if (kind === 'forward' || kind === 'backward') {
        if (blocked(a.uuid, kind === 'forward' ? 1 : -1)) {
          return true
        }
      }
      switch (kind) {
        case 'front':
          return succeeded(store.moveToFront(networkId, a.uuid))
        case 'back':
          return succeeded(store.moveToBack(networkId, a.uuid))
        case 'forward':
          return succeeded(store.moveForward(networkId, a.uuid))
        case 'backward':
          return succeeded(store.moveBackward(networkId, a.uuid))
      }
    }),
  )
}

/**
 * Pulls the selected annotations to the foreground layer or pushes them to the
 * background, as one undo entry (Desktop records it as "Reorder Annotations").
 * They land in front of the target canvas in the order they painted.
 */
export const moveSelectedToCanvas = (
  networkId: IdType,
  canvas: AnnotationCanvas,
): boolean => {
  const rank = paintRank(useAnnotationStore.getState().get(networkId))
  // Each lands in front, so the back-most goes first.
  const moving = paintedTargets(networkId)
    .filter((a) => a.canvas !== canvas)
    .sort((a, b) => (rank.get(a.uuid) ?? 0) - (rank.get(b.uuid) ?? 0))
  if (moving.length === 0) {
    return false
  }
  return editAnnotations(networkId, AnnotationEditLabel.Reorder, () =>
    moving.every((a) =>
      succeeded(
        useAnnotationStore.getState().moveToCanvas(networkId, a.uuid, canvas),
      ),
    ),
  )
}

const lower = (uuid: string): string => uuid.toLowerCase()

/** `Group <n>` with the lowest `n` no annotation is named. */
const nextGroupName = (list: readonly Annotation[]): string => {
  const taken = new Set(list.map((a) => String(a.fields['name'] ?? '')))
  let n = 1
  while (taken.has(`Group ${n}`)) n += 1
  return `Group ${n}`
}

const numberField = (a: Annotation, field: string): number | undefined => {
  const value = a.fields[field]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** Whether `selected` can form a group: two or more sharing one parent. */
export const canGroup = (
  list: readonly Annotation[],
  selected: readonly Annotation[],
): boolean => {
  if (selected.length < 2) {
    return false
  }
  const parents = groupParents(list)
  const parent = parents.get(lower(selected[0].uuid))
  return selected.every((a) => parents.get(lower(a.uuid)) === parent)
}

/**
 * Groups the selected annotations as one undo entry and selects the new
 * group (Desktop `GroupAnnotationsTask.java:118-163`). Needs two or more
 * selected sharing one parent; the new group takes that parent's place.
 * Returns whether a group was made.
 */
export const groupSelectedAnnotations = (networkId: IdType): boolean => {
  const selected = selectedOf(networkId)
  const list = useAnnotationStore.getState().get(networkId)
  if (!canGroup(list, selected)) {
    return false
  }
  const parent = groupParents(list).get(lower(selected[0].uuid))
  const defined = (n: number | undefined): n is number => n !== undefined
  const xs = selected.map((a) => numberField(a, 'x')).filter(defined)
  const ys = selected.map((a) => numberField(a, 'y')).filter(defined)
  let groupUuid: string | undefined
  const done = editAnnotations(networkId, AnnotationEditLabel.Group, () => {
    const store = useAnnotationStore.getState()
    const added = store.add(networkId, {
      type: AnnotationType.Group,
      canvas: selected[0].canvas,
      fields: {
        name: nextGroupName(list),
        x: xs.length > 0 ? Math.min(...xs) : 0,
        y: ys.length > 0 ? Math.min(...ys) : 0,
        memberUUIDs: selected.map((a) => a.uuid).join(','),
        ...(parent === undefined ? {} : { parent: parent.uuid }),
      },
    })
    if (!succeeded(added) || added.value === undefined) {
      return false
    }
    const uuid = added.value
    groupUuid = uuid
    const updates: AnnotationUpdate[] = selected.map((a) => ({
      uuid: a.uuid,
      patch: { fields: { parent: uuid } },
    }))
    if (parent !== undefined) {
      const moved = new Set(selected.map((a) => lower(a.uuid)))
      const kept = memberUuidsOf(parent).filter((m) => !moved.has(lower(m)))
      updates.push({
        uuid: parent.uuid,
        patch: { fields: { memberUUIDs: [...kept, uuid].join(',') } },
      })
    }
    return succeeded(store.updateMany(networkId, updates))
  })
  if (done && groupUuid !== undefined) {
    useAnnotationStore.getState().setSelected(networkId, [groupUuid])
  }
  return done
}

/**
 * Ungroups the selected groups as one undo entry: each group's members move
 * to the group's parent, the group is removed, and the members become the
 * selection (Desktop `UngroupAnnotationsTask.java:113-137`).
 */
export const ungroupSelectedAnnotations = (networkId: IdType): boolean => {
  const groups = selectedOf(networkId).filter(
    (a) => a.type === AnnotationType.Group,
  )
  if (groups.length === 0) {
    return false
  }
  const freed: string[] = []
  const done = editAnnotations(networkId, AnnotationEditLabel.Ungroup, () =>
    groups.every((g) => {
      const store = useAnnotationStore.getState()
      const list = store.get(networkId)
      const parents = groupParents(list)
      const current = list.find((a) => lower(a.uuid) === lower(g.uuid))
      if (current === undefined) {
        return true
      }
      const members = list
        .filter((a) => parents.get(lower(a.uuid)) === current)
        .map((a) => a.uuid)
      const parent = parents.get(lower(current.uuid))
      const updates: AnnotationUpdate[] = members.map((m) => ({
        uuid: m,
        patch: { fields: { parent: parent?.uuid } },
      }))
      if (parent !== undefined) {
        const siblings = memberUuidsOf(parent).flatMap((m) =>
          lower(m) === lower(current.uuid) ? members : [m],
        )
        updates.push({
          uuid: parent.uuid,
          patch: { fields: { memberUUIDs: siblings.join(',') } },
        })
      }
      freed.push(...members)
      return (
        succeeded(store.updateMany(networkId, updates)) &&
        succeeded(store.deleteMany(networkId, [current.uuid]))
      )
    }),
  )
  if (done) {
    const remaining = new Set(
      useAnnotationStore
        .getState()
        .get(networkId)
        .map((a) => lower(a.uuid)),
    )
    // A nested group's members are freed twice: once from it, once from the
    // selected group they moved into.
    const seen = new Set<string>()
    useAnnotationStore.getState().setSelected(
      networkId,
      freed.filter((uuid) => {
        const key = lower(uuid)
        if (!remaining.has(key) || seen.has(key)) return false
        seen.add(key)
        return true
      }),
    )
  }
  return done
}

/** Renames an annotation as one undo entry. A blank name changes nothing. */
export const renameAnnotation = (
  networkId: IdType,
  uuid: string,
  name: string,
): boolean => {
  const trimmed = name.trim()
  return (
    trimmed !== '' &&
    applyAnnotationUpdates(networkId, AnnotationEditLabel.Rename, [
      { uuid, patch: { fields: { name: trimmed } } },
    ])
  )
}

/**
 * The list one side of a `SET_ANNOTATIONS` entry leads to from `current`: a
 * patch applied to it, or the whole list an entry persisted before patches
 * holds. Throws on a malformed entry or a patch that no longer fits.
 */
const listFromRecorded = (
  recorded: unknown,
  current: readonly string[],
): string[] => {
  if (Array.isArray(recorded)) {
    if (!recorded.every((s) => typeof s === 'string')) {
      throw new Error('malformed SET_ANNOTATIONS entry')
    }
    return recorded
  }
  if (typeof recorded !== 'object' || recorded === null) {
    throw new Error('malformed SET_ANNOTATIONS entry')
  }
  return applyAnnotationPatch(recorded as AnnotationListPatch, current)
}

/**
 * Undo and redo of `SET_ANNOTATIONS`: writes the recorded list back and clears
 * the network's annotation selection (Desktop reloads the list, losing it).
 * Each node arrow goes back to the node the entry recorded for it, at that
 * node's current centre, and the list is written once, so
 * `annotation:changed` fires once. An entry stored before entries recorded
 * nodes keeps the current arrow-to-node map.
 * Throws on a malformed persisted entry, or a patch the list no longer fits,
 * which the undo stack discards.
 */
export const replayAnnotationSnapshot = (params: any[]): void => {
  const [networkId, recorded, arrowNodes] = params
  if (typeof networkId !== 'string') {
    throw new Error('malformed SET_ANNOTATIONS entry')
  }
  const nodes =
    typeof arrowNodes === 'object' &&
    arrowNodes !== null &&
    !Array.isArray(arrowNodes) &&
    Object.values(arrowNodes).every((n) => typeof n === 'string')
      ? (arrowNodes as Record<string, string>)
      : undefined
  const store = useAnnotationStore.getState()
  const strings = listFromRecorded(
    recorded,
    serializeAnnotations(store.get(networkId)),
  )
  const result = store.restore(networkId, strings, nodeViewOf(networkId), nodes)
  if (!result.ok) {
    throw new Error(result.diagnostics.map((d) => d.message).join('; '))
  }
  store.setSelected(networkId, [])
}

/**
 * The summary an undo or redo of `SET_NETWORK_SUMMARY` writes: `summary` with
 * the network's current `__Annotations` property in place of its own. The
 * entry holds the whole summary, and annotations change without it (their
 * own undo entries, arrows following a node), so its copy is out of date.
 */
export const summaryKeepingAnnotations = <
  T extends { readonly properties?: readonly NetworkProperty[] },
>(
  networkId: IdType,
  summary: T,
): T => {
  const current = useNetworkSummaryStore.getState().summaries[networkId]
  if (current === undefined || !Array.isArray(summary?.properties)) {
    return summary
  }
  const isAnnotations = (p: NetworkProperty): boolean =>
    p.predicateString === ANNOTATIONS_KEY
  const kept = current.properties?.find(isAnnotations)
  const others = summary.properties.filter((p) => !isAnnotations(p))
  let properties: NetworkProperty[]
  if (kept === undefined) {
    properties = others
  } else if (summary.properties.some(isAnnotations)) {
    properties = summary.properties.map((p) => (isAnnotations(p) ? kept : p))
  } else {
    properties = [...others, kept]
  }
  return { ...summary, properties }
}
