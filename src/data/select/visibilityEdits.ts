import { DisplayMode } from '../../models/FilterModel/DisplayMode'
import type { AppliedWorkspaceFilter } from '../../models/FilterModel/FilterTree'
import { getWorkspaceFilter } from '../../models/FilterModel/impl/workspaceFiltersImpl'
import type { IdType } from '../../models/IdType'
import {
  EdgeVisualPropertyName,
  NodeVisualPropertyName,
} from '../../models/VisualStyleModel/VisualPropertyName'
import { VisibilityType } from '../../models/VisualStyleModel/VisualPropertyValue/VisibilityType'
import { switchOffSubnetworkFilter } from '../filter/applyWorkspaceFilter'
import { cancelAutoApply } from '../filter/pendingAutoApply'
import { useFilterStore } from '../hooks/stores/FilterStore'
import { useViewModelStore } from '../hooks/stores/ViewModelStore'
import { useVisualStyleStore } from '../hooks/stores/VisualStyleStore'

/**
 * The visibility changes behind the Select menu's Hide Selected and Show All,
 * with the undo and redo of each (#1167). Plain functions over the stores.
 *
 * Applying a filter changes the same bypasses but records no undo entry, so a
 * filter may have run between an edit and its undo. Undo therefore changes
 * only the elements the edit changed, never the whole bypass map.
 */

type VisibilityName =
  | typeof NodeVisualPropertyName.NodeVisibility
  | typeof EdgeVisualPropertyName.EdgeVisibility
type Bypasses = ReadonlyMap<IdType, VisibilityType>

const { NodeVisibility } = NodeVisualPropertyName
const { EdgeVisibility } = EdgeVisualPropertyName

/**
 * Undo params of HIDE_ELEMENTS: the elements that were hidden, and the bypass
 * values some of them had before
 */
export type HideUndoParams = [
  networkId: IdType,
  nodeIds: IdType[],
  edgeIds: IdType[],
  previousNodes: Bypasses,
  previousEdges: Bypasses,
]

/** What Show All released, besides the bypasses */
interface ReleasedFilters {
  // The network's applied filter before Show All, in either mode
  readonly applied: AppliedWorkspaceFilter | null
  // Whether the subnetwork's `filterWidgets` filter was switched off
  readonly subnetworkFilter: boolean
}

/** Undo params of SHOW_ALL_ELEMENTS: the bypasses that were removed */
export type ShowAllUndoParams = [
  networkId: IdType,
  nodes: Bypasses,
  edges: Bypasses,
  released: ReleasedFilters,
]

const getBypasses = (networkId: IdType, vpName: VisibilityName): Bypasses => {
  const { visualStyles } = useVisualStyleStore.getState()
  // A network with no style: the store would ignore the edit, and an undo
  // would count as replayed
  if (!Object.hasOwn(visualStyles, networkId)) {
    throw new Error(`Network ${networkId} has no style`)
  }
  return visualStyles[networkId][vpName].bypassMap as Bypasses
}

const pick = (bypasses: Bypasses, ids: readonly IdType[]): Bypasses => {
  const picked = new Map<IdType, VisibilityType>()
  ids.forEach((id) => {
    const value = bypasses.get(id)
    if (value !== undefined) picked.set(id, value)
  })
  return picked
}

const getApplied = (networkId: IdType): AppliedWorkspaceFilter | null => {
  const { appliedWorkspaceFilters } = useFilterStore.getState()
  return Object.hasOwn(appliedWorkspaceFilters, networkId)
    ? appliedWorkspaceFilters[networkId]
    : null
}

/** Whether the network has a `filterWidgets` filter, switched on or off */
const hasSubnetworkFilter = (networkId: IdType, on: boolean): boolean => {
  const { filterConfigs } = useFilterStore.getState()
  return (
    Object.hasOwn(filterConfigs, networkId) &&
    (filterConfigs[networkId].enabled !== false) === on
  )
}

/**
 * Hide nodes and edges with a "none" visibility bypass and deselect them, so
 * nothing hidden stays selected. Returns the undo params, which leave out the
 * elements that were already hidden.
 */
export const hideElements = (
  networkId: IdType,
  nodeIds: readonly IdType[],
  edgeIds: readonly IdType[],
): HideUndoParams => {
  const hide = (
    vpName: VisibilityName,
    ids: readonly IdType[],
  ): [IdType[], Bypasses] => {
    const before = getBypasses(networkId, vpName)
    const changed = ids.filter((id) => before.get(id) !== VisibilityType.None)
    if (changed.length > 0) {
      useVisualStyleStore
        .getState()
        .setBypass(networkId, vpName, changed, VisibilityType.None)
    }
    return [changed, pick(before, changed)]
  }
  const [hiddenNodes, previousNodes] = hide(NodeVisibility, nodeIds)
  const [hiddenEdges, previousEdges] = hide(EdgeVisibility, edgeIds)

  const { getViewModel, exclusiveSelect } = useViewModelStore.getState()
  const view = getViewModel(networkId)
  if (view !== undefined) {
    const nodes = new Set(nodeIds)
    const edges = new Set(edgeIds)
    exclusiveSelect(
      networkId,
      view.selectedNodes.filter((id) => !nodes.has(id)),
      view.selectedEdges.filter((id) => !edges.has(id)),
    )
  }
  return [networkId, hiddenNodes, hiddenEdges, previousNodes, previousEdges]
}

/**
 * Remove every node and edge visibility bypass of the network, whoever wrote
 * it, and release the filters that hid something. Returns the undo params.
 */
export const showAllElements = (networkId: IdType): ShowAllUndoParams => {
  const nodes = getBypasses(networkId, NodeVisibility)
  const edges = getBypasses(networkId, EdgeVisibility)
  const released: ReleasedFilters = {
    applied: getApplied(networkId),
    subnetworkFilter: hasSubnetworkFilter(networkId, true),
  }

  cancelAutoApply(networkId)
  const { setBypassMap } = useVisualStyleStore.getState()
  setBypassMap(networkId, NodeVisibility, new Map())
  setBypassMap(networkId, EdgeVisibility, new Map())
  if (released.applied?.displayMode === DisplayMode.SHOW_HIDE) {
    useFilterStore.getState().deleteAppliedWorkspaceFilter(networkId)
  }
  switchOffSubnetworkFilter(networkId)

  return [networkId, nodes, edges, released]
}

// Params come from a stored stack, so their shape is checked before use. A
// throw makes useUndoStack discard the entry.

const isIds = (value: unknown): value is IdType[] =>
  Array.isArray(value) && value.every((id) => typeof id === 'string')

const isBypasses = (value: unknown): value is Bypasses =>
  value instanceof Map &&
  [...value].every(
    ([id, visibility]) =>
      typeof id === 'string' &&
      (visibility === VisibilityType.None ||
        visibility === VisibilityType.Element),
  )

const isReleased = (value: unknown): value is ReleasedFilters => {
  if (typeof value !== 'object' || value === null) return false
  const { applied, subnetworkFilter } = value as Record<string, unknown>
  if (typeof subnetworkFilter !== 'boolean') return false
  if (applied === null) return true
  if (typeof applied !== 'object') return false
  const { filterId, displayMode } = applied as Record<string, unknown>
  return (
    typeof filterId === 'string' &&
    (displayMode === DisplayMode.SELECT ||
      displayMode === DisplayMode.SHOW_HIDE)
  )
}

/** Give each value back to its elements, in one store write per value */
const restore = (
  networkId: IdType,
  vpName: VisibilityName,
  bypasses: Bypasses,
): void => {
  Object.values(VisibilityType).forEach((value) => {
    const ids = [...bypasses.keys()].filter((id) => bypasses.get(id) === value)
    if (ids.length > 0) {
      useVisualStyleStore.getState().setBypass(networkId, vpName, ids, value)
    }
  })
}

/**
 * Undo of HIDE_ELEMENTS. An element that is no longer hidden is skipped: a
 * filter changed it since. The selection is left alone.
 */
export const undoHideElements = (params: unknown[]): void => {
  const [networkId, nodeIds, edgeIds, previousNodes, previousEdges] = params
  if (
    typeof networkId !== 'string' ||
    !isIds(nodeIds) ||
    !isIds(edgeIds) ||
    !isBypasses(previousNodes) ||
    !isBypasses(previousEdges)
  ) {
    throw new Error('Malformed HIDE_ELEMENTS params')
  }
  const show = (
    vpName: VisibilityName,
    ids: IdType[],
    previous: Bypasses,
  ): void => {
    const current = getBypasses(networkId, vpName)
    const hidden = ids.filter((id) => current.get(id) === VisibilityType.None)
    const without = hidden.filter((id) => !previous.has(id))
    if (without.length > 0) {
      useVisualStyleStore.getState().deleteBypass(networkId, vpName, without)
    }
    restore(networkId, vpName, pick(previous, hidden))
  }
  show(NodeVisibility, nodeIds, previousNodes)
  show(EdgeVisibility, edgeIds, previousEdges)
}

/** Redo of HIDE_ELEMENTS. Returns the params of the next undo. */
export const redoHideElements = (params: unknown[]): HideUndoParams => {
  const [networkId, nodeIds, edgeIds] = params
  if (typeof networkId !== 'string' || !isIds(nodeIds) || !isIds(edgeIds)) {
    throw new Error('Malformed HIDE_ELEMENTS params')
  }
  return hideElements(networkId, nodeIds, edgeIds)
}

/**
 * Undo of SHOW_ALL_ELEMENTS: put back the removed bypasses, except where an
 * element has a newer one. A show-mode filter applied since keeps its result:
 * nothing is put back. The filters Show All released are reported as
 * applied again, unless another filter is applied by then.
 */
export const undoShowAllElements = (params: unknown[]): void => {
  const [networkId, nodes, edges, released] = params
  if (
    typeof networkId !== 'string' ||
    !isBypasses(nodes) ||
    !isBypasses(edges) ||
    !isReleased(released)
  ) {
    throw new Error('Malformed SHOW_ALL_ELEMENTS params')
  }
  // Show All drops a show-mode record, so this filter was applied since. It
  // decides the visibility of every element, and one it shows has no bypass.
  const current = getApplied(networkId)
  if (current?.displayMode === DisplayMode.SHOW_HIDE) return

  const putBack = (vpName: VisibilityName, removed: Bypasses): void => {
    const newer = getBypasses(networkId, vpName)
    restore(
      networkId,
      vpName,
      new Map([...removed].filter(([id]) => !newer.has(id))),
    )
  }
  putBack(NodeVisibility, nodes)
  putBack(EdgeVisibility, edges)

  const { applied, subnetworkFilter } = released
  const wasShown = applied?.displayMode === DisplayMode.SHOW_HIDE
  // Show All drops a show-mode record and keeps a select-mode one
  const left = wasShown ? null : applied
  if (
    current?.filterId !== left?.filterId ||
    current?.displayMode !== left?.displayMode
  ) {
    return
  }
  const store = useFilterStore.getState()
  if (wasShown) {
    // Not over a subnetwork filter switched on since: it owns the visibility
    if (
      getWorkspaceFilter(store.workspaceFilters, applied.filterId) !==
        undefined &&
      !hasSubnetworkFilter(networkId, true)
    ) {
      store.setAppliedWorkspaceFilter(networkId, {
        filterId: applied.filterId,
        displayMode: DisplayMode.SHOW_HIDE,
      })
    }
  } else if (subnetworkFilter && hasSubnetworkFilter(networkId, false)) {
    store.setFilterEnabled(networkId, true)
  }
}

/** Redo of SHOW_ALL_ELEMENTS. Returns the params of the next undo. */
export const redoShowAllElements = (params: unknown[]): ShowAllUndoParams => {
  const [networkId] = params
  if (typeof networkId !== 'string') {
    throw new Error('Malformed SHOW_ALL_ELEMENTS params')
  }
  return showAllElements(networkId)
}
