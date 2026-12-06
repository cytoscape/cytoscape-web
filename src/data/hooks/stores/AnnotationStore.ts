// Typed network annotations, the source of truth for edits. The persisted
// form is the network summary's
// `__Annotations` property: every change writes the list back there, so
// IndexedDB, CX2 export, NDEx save and Open in Desktop carry it unchanged.
// The store keeps no copy of its own in IndexedDB.
//
// A list is read from the summary on first use and read again whenever the
// summary's value is not the one it was read from or last wrote, so a
// summary replaced elsewhere (an NDEx reload) is never shadowed.

import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'

import {
  addAnnotation,
  addAnnotations,
  type Annotation,
  type AnnotationResult,
  ANNOTATIONS_KEY,
  AnnotationWriteCode,
  deleteAnnotations,
  moveBackward,
  moveForward,
  moveToBack,
  moveToCanvas,
  moveToFront,
  nodeAtPoint,
  type NodeBox,
  nodeTargetOf,
  readAnnotations,
  reorderAnnotation,
  retargetNodeArrows as retargetNodeArrowsModel,
  serializeAnnotations,
  updateAnnotation,
  updateAnnotations,
} from '../../../models/AnnotationModel'
import { IdType } from '../../../models/IdType'
import type { NetworkProperty } from '../../../models/NetworkSummaryModel'
import type { AnnotationStoreModel } from '../../../models/StoreModel/AnnotationStoreModel'
import { ValueTypeName } from '../../../models/TableModel/ValueTypeName'
import type { NetworkView } from '../../../models/ViewModel'
import { nodeSizeResolver } from '../../../models/VisualStyleModel/impl/computeViewUtil'
import { useNetworkSummaryStore } from './NetworkSummaryStore'
import { useTableStore } from './TableStore'
import { useVisualStyleStore } from './VisualStyleStore'
import { useWorkspaceStore } from './WorkspaceStore'

const finiteOr = (v: unknown, fallback: () => number): number => {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const f = fallback()
  return Number.isFinite(f) ? f : 0
}

/**
 * Each node's box. A view read back from IndexedDB has empty per-node values
 * until the network renders (`serializeNetworkView`), so a missing width or
 * height comes from the network's visual style and node table.
 */
const nodeBoxesOf = (
  networkId: IdType,
  view: NetworkView | undefined,
): NodeBox[] => {
  if (view === undefined) return []
  let fromStyle: ((id: IdType) => { width: number; height: number }) | null =
    null
  const styleSize = (id: IdType) => {
    if (fromStyle === null) {
      const vs = useVisualStyleStore.getState().visualStyles[networkId]
      fromStyle =
        vs === undefined
          ? () => ({ width: 0, height: 0 })
          : nodeSizeResolver(
              vs,
              useTableStore.getState().tables[networkId]?.nodeTable,
            )
    }
    return fromStyle(id)
  }
  const boxes: NodeBox[] = []
  for (const nv of Object.values(view.nodeViews)) {
    boxes.push({
      id: nv.id,
      x: nv.x,
      y: nv.y,
      width: finiteOr(
        nv.values?.get('nodeWidth'),
        () => styleSize(nv.id).width,
      ),
      height: finiteOr(
        nv.values?.get('nodeHeight'),
        () => styleSize(nv.id).height,
      ),
    })
  }
  return boxes
}

/**
 * `existing` plus the node under each node arrow of `list` that it does not
 * bind yet. Returns `existing` itself when `view` places none on a node.
 */
const resolveBindings = (
  networkId: IdType,
  list: readonly Annotation[],
  existing: Readonly<Record<string, string>>,
  view: NetworkView,
): Readonly<Record<string, string>> => {
  const unresolved: Array<{ key: string; x: number; y: number }> = []
  for (const a of list) {
    const saved = nodeTargetOf(a)
    if (saved === undefined) continue
    const key = a.uuid.toLowerCase()
    if (existing[key] === undefined) {
      unresolved.push({ key, x: saved.x, y: saved.y })
    }
  }
  if (unresolved.length === 0) {
    return existing
  }
  const boxes = nodeBoxesOf(networkId, view)
  const resolved: Record<string, string> = {}
  let found = false
  for (const u of unresolved) {
    const nodeId = nodeAtPoint(boxes, u)
    if (nodeId !== undefined) {
      resolved[u.key] = nodeId
      found = true
    }
  }
  return found ? { ...existing, ...resolved } : existing
}

const touchesArrowTarget = (fields?: Record<string, unknown>): boolean =>
  fields !== undefined &&
  ('targetNode' in fields ||
    'targetPoint' in fields ||
    'targetAnnotation' in fields)

const summaryValue = (
  networkId: IdType,
): { found: boolean; property?: NetworkProperty } => {
  const summary = useNetworkSummaryStore.getState().summaries[networkId]
  if (summary === undefined) {
    return { found: false }
  }
  return {
    found: true,
    property: summary.properties?.find(
      (p) => p.predicateString === ANNOTATIONS_KEY,
    ),
  }
}

/** Two lists serialize to the same `__Annotations` value. */
const sameList = (
  a: readonly Annotation[],
  b: readonly Annotation[],
): boolean => a.length === b.length && a.every((x, i) => x.raw === b[i].raw)

export const useAnnotationStore = create(
  immer<AnnotationStoreModel>((set, get) => {
    /**
     * Applies a model change and writes the list back on success. `bind`
     * edits the network's arrow-to-node map when the change is accepted. It
     * runs in the same store write as the list, so a subscriber that hears
     * the new list (an `annotation:changed` listener) reads the new map too,
     * and a binding that subscriber adds is not overwritten afterwards.
     */
    const commit = <T>(
      networkId: IdType,
      change: (list: readonly Annotation[]) => AnnotationResult<T>,
      bind?: (state: AnnotationStoreModel) => void,
    ): AnnotationResult<T> => {
      const list = get().get(networkId)
      const { found, property } = summaryValue(networkId)
      if (
        property !== undefined &&
        property.dataType !== ValueTypeName.ListString &&
        property.dataType !== ValueTypeName.String
      ) {
        // AW5: a declaration of another type is not ours to overwrite.
        // `string` is what import assigned an undeclared `__Annotations`
        // list before `networkPropertyType` typed it, and summaries stored
        // then still say so; it is read and written back as
        // `list_of_string` below.
        return {
          ok: false,
          annotations: list,
          diagnostics: [
            {
              code: AnnotationWriteCode.MalformedDeclaration,
              severity: 'error',
              message: `${ANNOTATIONS_KEY} is declared ${property.dataType}, not ${ValueTypeName.ListString}`,
            },
          ],
        }
      }
      const result = change(list)
      if (!result.ok || sameList(list, result.annotations)) {
        // A rejected change, or one that leaves every annotation as it was
        // (an empty batch, a move to the current position): nothing to write
        // and nothing to mark modified.
        if (result.ok && bind !== undefined) {
          set(bind)
        }
        return result
      }
      let source: unknown = undefined
      if (found) {
        const summary = useNetworkSummaryStore.getState().summaries[networkId]
        const strings = serializeAnnotations(result.annotations)
        const written: NetworkProperty = {
          predicateString: ANNOTATIONS_KEY,
          value: strings,
          dataType: ValueTypeName.ListString,
          subNetworkId: property?.subNetworkId ?? null,
        }
        // AW5: the first add declares the attribute.
        const properties =
          property === undefined
            ? [...summary.properties, written]
            : summary.properties.map((p) => (p === property ? written : p))
        useNetworkSummaryStore.getState().update(networkId, { properties })
        source = summaryValue(networkId).property?.value
        useWorkspaceStore.getState().setNetworkModified(networkId, true)
      }
      set((state) => {
        state.annotations[networkId] = result.annotations as Annotation[]
        state.sources[networkId] = source
        if (!found) {
          // No summary to write to: hold the list as `load` does, or the
          // next `get` would discard it.
          state.detached[networkId] = true
        }
        bind?.(state)
      })
      return result
    }

    return {
      annotations: {},
      sources: {},
      detached: {},
      selected: {},
      creating: undefined,
      lastStyles: {},
      propertiesOpen: false,
      clipboard: undefined,
      styleClipboard: undefined,
      arrowNodes: {},

      get(networkId) {
        const state = get()
        const { found, property } = summaryValue(networkId)
        const known = Object.prototype.hasOwnProperty.call(
          state.annotations,
          networkId,
        )
        if (!found) {
          if (state.detached[networkId]) {
            return state.annotations[networkId] ?? []
          }
          if (known) {
            set((draft) => {
              delete draft.annotations[networkId]
              delete draft.sources[networkId]
              delete draft.arrowNodes[networkId]
            })
          }
          return []
        }
        const value = property?.value
        // A held list gives way to the summary once one appears, even when
        // the summary has no `__Annotations` (source undefined === value).
        if (
          known &&
          !state.detached[networkId] &&
          state.sources[networkId] === value
        ) {
          return state.annotations[networkId]
        }
        const { annotations } = readAnnotations(value)
        set((draft) => {
          draft.annotations[networkId] = annotations
          draft.sources[networkId] = value
          delete draft.detached[networkId]
          delete draft.arrowNodes[networkId]
        })
        return get().annotations[networkId]
      },

      load(networkId, value) {
        const { annotations } = readAnnotations(value)
        set((state) => {
          state.annotations[networkId] = annotations
          state.sources[networkId] = value
          state.detached[networkId] = true
          delete state.arrowNodes[networkId]
        })
      },

      add: (networkId, input) =>
        commit(networkId, (list) => addAnnotation(list, input)),
      addMany: (networkId, inputs) =>
        commit(networkId, (list) => addAnnotations(list, inputs)),
      update: (networkId, uuid, patch) =>
        commit(
          networkId,
          (list) => updateAnnotation(list, uuid, patch),
          touchesArrowTarget(patch.fields)
            ? (state) => {
                delete state.arrowNodes[networkId]?.[uuid.toLowerCase()]
              }
            : undefined,
        ),
      updateMany: (networkId, updates) => {
        const cleared = updates.filter((u) =>
          touchesArrowTarget(u.patch.fields),
        )
        return commit(
          networkId,
          (list) => updateAnnotations(list, updates),
          cleared.length > 0
            ? (state) => {
                const map = state.arrowNodes[networkId]
                if (map !== undefined) {
                  for (const u of cleared) {
                    delete map[u.uuid.toLowerCase()]
                  }
                }
              }
            : undefined,
        )
      },
      delete: (networkId, uuid) =>
        commit(networkId, (list) => deleteAnnotations(list, [uuid])),
      deleteMany: (networkId, uuids) =>
        commit(networkId, (list) => deleteAnnotations(list, uuids)),
      reorder: (networkId, uuid, newIndex) =>
        commit(networkId, (list) => reorderAnnotation(list, uuid, newIndex)),
      moveToFront: (networkId, uuid) =>
        commit(networkId, (list) => moveToFront(list, uuid)),
      moveToBack: (networkId, uuid) =>
        commit(networkId, (list) => moveToBack(list, uuid)),
      moveForward: (networkId, uuid) =>
        commit(networkId, (list) => moveForward(list, uuid)),
      moveBackward: (networkId, uuid) =>
        commit(networkId, (list) => moveBackward(list, uuid)),
      moveToCanvas: (networkId, uuid, canvas) =>
        commit(networkId, (list) => moveToCanvas(list, uuid, canvas)),

      replace: (networkId, value) =>
        commit(networkId, () => ({
          ok: true,
          value: undefined,
          annotations: readAnnotations([...value]).annotations,
          diagnostics: [],
        })),

      setCreating(mode) {
        set((state) => {
          state.creating = mode === undefined ? undefined : { ...mode }
        })
      },

      setLastStyle(type, style) {
        set((state) => {
          state.lastStyles[type] = { ...style }
        })
      },

      setPropertiesOpen(open) {
        set((state) => {
          state.propertiesOpen = open
        })
      },

      setClipboard(clipboard) {
        set((state) => {
          state.clipboard =
            clipboard === undefined
              ? undefined
              : {
                  annotations: [...clipboard.annotations] as Annotation[],
                  selected: [...clipboard.selected],
                  pastes: { ...clipboard.pastes },
                  ...(clipboard.arrowNodes && {
                    arrowNodes: {
                      networkId: clipboard.arrowNodes.networkId,
                      nodes: { ...clipboard.arrowNodes.nodes },
                    },
                  }),
                }
        })
      },

      setStyleClipboard(clipboard) {
        set((state) => {
          state.styleClipboard =
            clipboard === undefined
              ? undefined
              : { type: clipboard.type, style: { ...clipboard.style } }
        })
      },

      notePaste(networkId) {
        set((state) => {
          if (state.clipboard === undefined) return
          state.clipboard.pastes[networkId] =
            (state.clipboard.pastes[networkId] ?? 0) + 1
        })
      },

      setSelected(networkId, uuids) {
        const current = get().selected[networkId] ?? []
        const same =
          current.length === uuids.length &&
          current.every((uuid, i) => uuid === uuids[i])
        // The properties editor follows a single click to another
        // annotation. Any other selection closes it, so a later single click
        // only selects; "Modify Annotation..." reopens it on several.
        const close = uuids.length !== 1 && get().propertiesOpen
        if (same && !close) {
          return
        }
        set((state) => {
          if (!same) {
            state.selected[networkId] = [...uuids]
          }
          if (close) {
            state.propertiesOpen = false
          }
        })
      },

      setArrowNode(networkId, arrowUuid, nodeId) {
        set((state) => {
          const map = (state.arrowNodes[networkId] ??= {})
          map[arrowUuid.toLowerCase()] = nodeId
        })
      },

      resolveArrowNodes(networkId, view) {
        const list = get().get(networkId)
        const existing = get().arrowNodes[networkId] ?? {}
        if (view === undefined) {
          return existing
        }
        const resolved = resolveBindings(networkId, list, existing, view)
        if (resolved !== existing) {
          set((state) => {
            state.arrowNodes[networkId] = {
              ...state.arrowNodes[networkId],
              ...resolved,
            }
          })
        }
        return get().arrowNodes[networkId] ?? {}
      },

      restore(networkId, value, view, arrowNodes) {
        // Read first: a list read again from a changed summary drops the
        // bindings, which must not happen after they are set below.
        get().get(networkId)
        const restored = readAnnotations([...value]).annotations
        const known = arrowNodes ?? get().arrowNodes[networkId] ?? {}
        const kept: Record<string, string> = {}
        for (const a of restored) {
          const key = a.uuid.toLowerCase()
          if (nodeTargetOf(a) !== undefined && known[key] !== undefined) {
            kept[key] = known[key]
          }
        }
        let bindings: Readonly<Record<string, string>> = kept
        let next: readonly Annotation[] = restored
        if (view !== undefined) {
          bindings = resolveBindings(networkId, restored, bindings, view)
          const nodeOf = bindings
          next = retargetNodeArrowsModel(
            restored,
            (nodeId) => {
              const nv = view.nodeViews[nodeId]
              return nv === undefined ? undefined : { x: nv.x, y: nv.y }
            },
            (uuid) => nodeOf[uuid.toLowerCase()],
          )
        }
        const written = bindings
        return commit<void>(
          networkId,
          () => ({
            ok: true,
            value: undefined,
            annotations: next,
            diagnostics: [],
          }),
          (state) => {
            state.arrowNodes[networkId] = { ...written }
          },
        )
      },

      retargetNodeArrows(networkId, view, resolveFrom) {
        if (view === undefined) {
          return
        }
        const list = get().get(networkId)
        if (!list.some((a) => nodeTargetOf(a) !== undefined)) {
          return
        }
        const map = get().resolveArrowNodes(networkId, resolveFrom ?? view)
        const next = retargetNodeArrowsModel(
          list,
          (nodeId) => {
            const nv = view.nodeViews[nodeId]
            return nv === undefined ? undefined : { x: nv.x, y: nv.y }
          },
          (uuid) => map[uuid.toLowerCase()],
        )
        if (next === list) {
          return
        }
        commit(networkId, () => ({
          ok: true,
          value: undefined,
          annotations: next,
          diagnostics: [],
        }))
      },

      remove(networkId) {
        set((state) => {
          delete state.annotations[networkId]
          delete state.sources[networkId]
          delete state.detached[networkId]
          delete state.selected[networkId]
          delete state.arrowNodes[networkId]
        })
      },

      removeAll() {
        set((state) => {
          state.annotations = {}
          state.sources = {}
          state.detached = {}
          state.selected = {}
          state.arrowNodes = {}
        })
      },
    }
  }),
)
