// What a node deletion does to the arrow annotations that end on the node.
// An arrow names its node by a saved point (`targetNode`); with the node gone
// the painter finds no node there and draws nothing. Each such arrow becomes
// a point arrow (`targetPoint`) at the node's last centre instead. The
// change belongs to the deletion's undo entry: the record `detach` returns
// goes into the entry's undo params and `reattach` replays it.

import { logStore } from '../../debug'
import { AnnotationType, nodeTargetOf } from '../../models/AnnotationModel'
import type { IdType } from '../../models/IdType'
import { useAnnotationStore } from '../hooks/stores/AnnotationStore'
import { useViewModelStore } from '../hooks/stores/ViewModelStore'

/** One arrow taken off a deleted node. */
export interface DetachedNodeArrow {
  readonly uuid: string
  readonly nodeId: IdType
  /** The arrow's `targetNode` before the deletion, restored as written. */
  readonly targetNode: string
  /** The `targetPoint` written in its place. */
  readonly targetPoint: string
}

/**
 * Turns every arrow annotation that ends on one of `nodeIds` into a point
 * arrow at that node's centre. Call BEFORE the node views are deleted: the
 * arrow's node is found by position. Records no undo entry of its own.
 *
 * A delete that can fail uses the two halves instead: `findNodeArrows`
 * before the delete, `detachNodeArrows` once it has succeeded.
 */
export const detachArrowsFromNodes = (
  networkId: IdType,
  nodeIds: readonly IdType[],
): DetachedNodeArrow[] =>
  detachNodeArrows(networkId, findNodeArrows(networkId, nodeIds))

/**
 * The arrows that end on one of `nodeIds`, with the point each becomes.
 * Changes no annotation. Call BEFORE the node views are deleted: the arrow's
 * node is found by position.
 */
export const findNodeArrows = (
  networkId: IdType,
  nodeIds: readonly IdType[],
): DetachedNodeArrow[] => {
  const store = useAnnotationStore.getState()
  const list = store.get(networkId)
  if (!list.some((a) => nodeTargetOf(a) !== undefined)) return []
  const view = useViewModelStore.getState().getViewModel(networkId)
  if (view === undefined) return []

  const nodeOf = store.resolveArrowNodes(networkId, view)
  const deleted = new Set(nodeIds)
  const detached: DetachedNodeArrow[] = []
  for (const a of list) {
    if (nodeTargetOf(a) === undefined) continue
    const nodeId = nodeOf[a.uuid.toLowerCase()]
    const nodeView = nodeId === undefined ? undefined : view.nodeViews[nodeId]
    if (nodeView === undefined || !deleted.has(nodeId)) continue
    detached.push({
      uuid: a.uuid,
      nodeId,
      targetNode: String(a.fields['targetNode']),
      targetPoint: `${nodeView.x},${nodeView.y}`,
    })
  }
  return detached
}

/**
 * Writes the arrows `findNodeArrows` found as point arrows. Call once the
 * node delete has succeeded, so a failed delete changes no annotation.
 * Returns the arrows written, for the delete's undo entry.
 */
export const detachNodeArrows = (
  networkId: IdType,
  detached: readonly DetachedNodeArrow[],
): DetachedNodeArrow[] => {
  if (detached.length === 0) return []
  const store = useAnnotationStore.getState()
  const result = store.updateMany(
    networkId,
    detached.map((d) => ({
      uuid: d.uuid,
      patch: { fields: { targetPoint: d.targetPoint, targetNode: undefined } },
    })),
  )
  if (!result.ok) {
    logStore.warn(
      `[detachNodeArrows]: arrows of ${networkId} left on deleted nodes: ${result.diagnostics.map((d) => d.message).join('; ')}`,
    )
    return []
  }
  return [...detached]
}

/**
 * Undo of `detachArrowsFromNodes`, called once the nodes are back: each arrow
 * ends on its node again. An arrow that is gone, or whose target changed
 * since the deletion, is left alone.
 */
export const reattachArrowsToNodes = (
  networkId: IdType,
  detached: readonly DetachedNodeArrow[] | undefined,
): void => {
  if (detached === undefined || detached.length === 0) return
  const store = useAnnotationStore.getState()
  const byUuid = new Map(
    store.get(networkId).map((a) => [a.uuid.toLowerCase(), a]),
  )
  const restorable = detached.filter((d) => {
    const a = byUuid.get(d.uuid.toLowerCase())
    return (
      a !== undefined &&
      a.type === AnnotationType.Arrow &&
      a.fields['targetPoint'] === d.targetPoint &&
      a.fields['targetAnnotation'] === undefined
    )
  })
  if (restorable.length === 0) return

  const result = store.updateMany(
    networkId,
    restorable.map((d) => ({
      uuid: d.uuid,
      patch: { fields: { targetPoint: undefined, targetNode: d.targetNode } },
    })),
  )
  if (!result.ok) {
    logStore.warn(
      `[reattachArrowsToNodes]: arrows of ${networkId} not restored: ${result.diagnostics.map((d) => d.message).join('; ')}`,
    )
    return
  }
  for (const d of restorable) {
    store.setArrowNode(networkId, d.uuid, d.nodeId)
  }
}
