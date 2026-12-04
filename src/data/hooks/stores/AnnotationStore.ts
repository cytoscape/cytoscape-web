// Typed network annotations, the source of truth for edits (annotation
// design decision 1). The persisted form is the network summary's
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
  readAnnotations,
  reorderAnnotation,
  serializeAnnotations,
  updateAnnotation,
  updateAnnotations,
} from '../../../models/AnnotationModel'
import { IdType } from '../../../models/IdType'
import type { NetworkProperty } from '../../../models/NetworkSummaryModel'
import type { AnnotationStoreModel } from '../../../models/StoreModel/AnnotationStoreModel'
import { ValueTypeName } from '../../../models/TableModel/ValueTypeName'
import { useNetworkSummaryStore } from './NetworkSummaryStore'
import { useWorkspaceStore } from './WorkspaceStore'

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
    /** Applies a model change and writes the list back on success. */
    const commit = <T>(
      networkId: IdType,
      change: (list: readonly Annotation[]) => AnnotationResult<T>,
    ): AnnotationResult<T> => {
      const list = get().get(networkId)
      const { found, property } = summaryValue(networkId)
      if (
        property !== undefined &&
        property.dataType !== ValueTypeName.ListString
      ) {
        // AW5: a declaration of another type is not ours to overwrite.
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
        })
        return get().annotations[networkId]
      },

      load(networkId, value) {
        const { annotations } = readAnnotations(value)
        set((state) => {
          state.annotations[networkId] = annotations
          state.sources[networkId] = value
          state.detached[networkId] = true
        })
      },

      add: (networkId, input) =>
        commit(networkId, (list) => addAnnotation(list, input)),
      addMany: (networkId, inputs) =>
        commit(networkId, (list) => addAnnotations(list, inputs)),
      update: (networkId, uuid, patch) =>
        commit(networkId, (list) => updateAnnotation(list, uuid, patch)),
      updateMany: (networkId, updates) =>
        commit(networkId, (list) => updateAnnotations(list, updates)),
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
                }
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
        // The properties editor shows for exactly one annotation. Any other
        // selection closes it, so a later single click only selects.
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

      remove(networkId) {
        set((state) => {
          delete state.annotations[networkId]
          delete state.sources[networkId]
          delete state.detached[networkId]
          delete state.selected[networkId]
        })
      },
    }
  }),
)
