// src/features/NetworkPanel/CyjsRenderer/useNodeGraphicsSync.ts
//
// Decides WHEN to run app render hooks, and for which nodes.
//
// Renderer-scoped on purpose: called from CyjsRenderer, so no hook work happens
// for background networks, and mounting is the natural first-run trigger.
//
// The hard part is not calling the hook — it is not calling it a hundred
// thousand times. `InMemoryTable` rebuilds EVERY row object on a column
// operation (createColumn, deleteColumn, setColumnName, duplicateColumn,
// applyValueToElements, setTable, add), so a single column rename reports every
// node as changed. Hence the coalescing window and the chunked flush below.

import { useEffect, useRef } from 'react'

import { logApp } from '../../../debug'
import { useNodeGraphicsStore } from '../../../data/hooks/stores/NodeGraphicsStore'
import { useTableStore } from '../../../data/hooks/stores/TableStore'
import { useUiStateStore } from '../../../data/hooks/stores/UiStateStore'
import { useViewModelStore } from '../../../data/hooks/stores/ViewModelStore'
import { useVisualStyleStore } from '../../../data/hooks/stores/VisualStyleStore'
import { isHydrating } from '../../../data/hooks/stores/hydrationContext'
import type { IdType } from '../../../models/IdType'
import type {
  NodeGraphicsRequest,
  RegisteredNodeGraphicsHook,
  ResolvedNodeGraphics,
  ResolvedNodeGraphicsLayer,
  ResolvedNodeGraphicsOverflow,
} from '../../../models/StoreModel/NodeGraphicsStoreModel'
import type {
  AttributeName,
  Table,
  ValueType,
} from '../../../models/TableModel'
import { detectRowDelta } from '../../../models/TableModel/impl/tableDiff'
import { NodeVisualPropertyName } from '../../../models/VisualStyleModel/VisualPropertyName'
import { customGraphicsLayoutResolver } from '../../../models/VisualStyleModel/impl/computeViewUtil'
import {
  layersOf,
  overflowOf,
  resolveLayers,
  stackNodeGraphics,
  type HookLayers,
} from './nodeGraphicsResolve'

/** Writes inside this window merge into one flush. */
const COALESCE_MS = 50
/** Nodes processed per animation frame, so a large batch never blocks one. */
const CHUNK_SIZE = 200
/**
 * Wall-clock a chunk may spend before yielding the frame.
 *
 * A node count alone does not bound a frame: a hook taking 12ms per node stays
 * under `SLOW_CALL_MS` yet CHUNK_SIZE of them blocks for seconds. At least one
 * node still runs per frame, so progress never stalls.
 */
const CHUNK_BUDGET_MS = 8
/** A synchronous hook call slower than this counts against the failure budget. */
const SLOW_CALL_MS = 16
/** Throws plus slow calls before a hook is disabled for the session. */
const FAILURE_BUDGET = 20

/**
 * True when a freshly resolved result is indistinguishable from the stored one.
 *
 * Compares every field, `hookId` included: a node now served by a different hook
 * must be re-attributed, or removing that hook would leave its image behind.
 */
const isSameGraphics = (
  existing: ResolvedNodeGraphics | undefined,
  next: ResolvedNodeGraphics,
): boolean => {
  if (existing === undefined || existing.hookId !== next.hookId) return false
  if ((existing.hookIds ?? []).join('\n') !== (next.hookIds ?? []).join('\n'))
    return false
  const a = layersOf(existing)
  const b = layersOf(next)
  return (
    a.length === b.length && a.every((layer, i) => isSameLayer(layer, b[i]))
  )
}

const isSameLayer = (
  a: ResolvedNodeGraphicsLayer,
  b: ResolvedNodeGraphicsLayer,
): boolean =>
  a.image === b.image &&
  a.fit === b.fit &&
  a.opacity === b.opacity &&
  a.crossOrigin === b.crossOrigin &&
  a.containment === b.containment &&
  (a.clip ?? 'node') === (b.clip ?? 'node') &&
  (a.order ?? 0) === (b.order ?? 0) &&
  sameOverflow(overflowOf(a), overflowOf(b))

const sameOverflow = (
  a: ResolvedNodeGraphicsOverflow,
  b: ResolvedNodeGraphicsOverflow,
): boolean =>
  a.top === b.top &&
  a.right === b.right &&
  a.bottom === b.bottom &&
  a.left === b.left

/**
 * The network's custom graphics layout resolver, or undefined while its style
 * is not loaded. Built once per flush: it builds the style's mappers.
 */
const customGraphicsLayoutFor = (networkId: IdType) => {
  const vs = useVisualStyleStore.getState().visualStyles[networkId]
  if (vs === undefined) return undefined
  return customGraphicsLayoutResolver(
    vs,
    useUiStateStore.getState().ui.visualStyleOptions[networkId]
      ?.visualEditorProperties,
  )
}

/**
 * Copy a table row for the hook, list values included.
 *
 * A spread alone shares every list-valued attribute with the host table, so a
 * hook could edit host data through it — or throw, because immer froze it.
 */
const copyRow = (
  row: Record<AttributeName, ValueType>,
): Record<AttributeName, ValueType> => {
  const copy: Record<AttributeName, ValueType> = { ...row }
  for (const key of Object.keys(copy)) {
    const value = copy[key]
    if (Array.isArray(value)) copy[key] = [...value] as ValueType
  }
  return copy
}

/**
 * What the hook chain answered for one node.
 *
 * `'declined'` and `'noop'` must stay distinct: declining is an answer that
 * clears the node's image, while `'noop'` — every hook threw or is disabled —
 * must leave the image a working hook already produced.
 */
type HookOutcome = ResolvedNodeGraphics | 'declined' | 'noop'

/**
 * Run the registered hooks for one network and return the resulting images.
 *
 * @param networkId - Network this renderer is showing
 * @returns nodeId → image, or undefined when no hook is registered
 */
export const useNodeGraphicsSync = (
  networkId: IdType,
): Record<IdType, ResolvedNodeGraphics> | undefined => {
  const hooks = useNodeGraphicsStore((state) => state.hooks)
  const images = useNodeGraphicsStore((state) => state.images[networkId])
  const refreshToken = useNodeGraphicsStore(
    (state) => state.refreshRequests[networkId]?.token,
  )
  const nodeTable = useTableStore((state) => state.tables[networkId]?.nodeTable)

  /** Nodes awaiting a hook run. */
  const pendingRef = useRef<Set<IdType>>(new Set())
  /** Set when every node needs a run (mount, hook change, whole-network refresh). */
  const pendingAllRef = useRef<boolean>(true)
  const prevNodeTableRef = useRef<Table | undefined>(undefined)
  /**
   * Bumped whenever queued work becomes invalid (network switch, hook change,
   * unmount). A chunk from an older generation is dropped rather than applied.
   */
  const generationRef = useRef<number>(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const rafRef = useRef<number | undefined>(undefined)
  /** hookId → throws + slow calls so far. */
  const failuresRef = useRef<Map<string, number>>(new Map())
  const degradedRef = useRef<Set<string>>(new Set())

  // Read in the flush without making it an effect dependency.
  const hooksRef = useRef<RegisteredNodeGraphicsHook[]>(hooks)
  hooksRef.current = hooks
  const nodeTableRef = useRef<Table | undefined>(nodeTable)
  nodeTableRef.current = nodeTable

  // ── The flush ──────────────────────────────────────────────────────────────

  const cancelScheduled = (): void => {
    if (timerRef.current !== undefined) {
      clearTimeout(timerRef.current)
      timerRef.current = undefined
    }
    if (rafRef.current !== undefined) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = undefined
    }
  }

  /**
   * Discard queued work: cancel the timer and any in-flight chunk loop, and bump
   * the generation so a chunk that already escaped cancellation drops its
   * results instead of applying them to the wrong network.
   */
  const invalidateQueuedWork = (): void => {
    generationRef.current++
    cancelScheduled()
  }

  const flushRef = useRef<() => void>(() => {})

  const schedule = (): void => {
    if (timerRef.current !== undefined) return
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined
      flushRef.current()
    }, COALESCE_MS)
  }

  flushRef.current = function flush(): void {
    const activeHooks = hooksRef.current.filter(
      (h) => !degradedRef.current.has(h.hookId),
    )
    const table = nodeTableRef.current

    if (activeHooks.length === 0 || table === undefined) {
      pendingRef.current.clear()
      pendingAllRef.current = false
      return
    }

    // A peer tab's edit arrives as a full-table replace, so every row looks
    // changed. Wait it out rather than re-running the hook for the whole
    // network; the pending set is preserved, so nothing is lost.
    if (isHydrating()) {
      schedule()
      return
    }

    const targets = pendingAllRef.current
      ? Array.from(table.rows.keys())
      : Array.from(pendingRef.current)

    pendingRef.current.clear()
    pendingAllRef.current = false

    if (targets.length === 0) return

    const generation = generationRef.current
    const viewModel = useViewModelStore.getState().getViewModel(networkId)
    const layoutOf = customGraphicsLayoutFor(networkId)
    const sizeLocked =
      useUiStateStore.getState().ui.visualStyleOptions[networkId]
        ?.visualEditorProperties?.nodeSizeLocked === true

    let index = 0

    const processChunk = (): void => {
      rafRef.current = undefined
      // Network switched, hook changed, or unmounted while chunks were queued.
      if (generation !== generationRef.current) return

      const entries: Array<[IdType, ResolvedNodeGraphics]> = []
      /** Nodes the hook used to serve and now declines. */
      const declined: IdType[] = []
      const end = Math.min(index + CHUNK_SIZE, targets.length)
      const existing = useNodeGraphicsStore.getState().images[networkId] ?? {}
      // The live table, not the snapshot `targets` came from: a node deleted
      // mid-flush was already cleared by the table-diff effect, and writing it
      // back from a stale snapshot would resurrect its image.
      const currentTable = nodeTableRef.current
      if (currentTable === undefined) {
        // The table is momentarily absent, not gone: a peer-tab replace clears
        // it before setting the new one. Returning alone would drop every node
        // this flush had not reached yet, so put them back and retry.
        for (let i = index; i < targets.length; i++) {
          pendingRef.current.add(targets[i])
        }
        schedule()
        return
      }

      const chunkStart = index
      const chunkStartedAt = performance.now()

      for (; index < end; index++) {
        if (
          index > chunkStart &&
          performance.now() - chunkStartedAt > CHUNK_BUDGET_MS
        ) {
          break
        }

        const nodeId = targets[index]
        const row = currentTable.rows.get(nodeId)
        // Deleted between queueing and now; the table-diff effect already
        // dropped its image.
        if (row === undefined) continue

        const nodeView = viewModel?.nodeViews[nodeId]
        const height = nodeView?.values.get(
          NodeVisualPropertyName.NodeHeight,
        ) as number | undefined
        const request: NodeGraphicsRequest = {
          networkId,
          nodeId,
          // A copy: an app must not be able to mutate host table state.
          attributes: copyRow(row),
          // A size-locked node draws as a square of its height, as the
          // renderer draws it.
          width: sizeLocked
            ? height
            : (nodeView?.values.get(NodeVisualPropertyName.NodeWidth) as
                | number
                | undefined),
          height,
          borderWidth: nodeView?.values.get(
            NodeVisualPropertyName.NodeBorderWidth,
          ) as number | undefined,
          customGraphics: layoutOf?.(nodeId, row),
        }

        const outcome = runHooks(activeHooks, request)
        // No hook answered — every one threw or is disabled. Leave whatever a
        // working hook produced earlier in place.
        if (outcome === 'noop') continue
        if (outcome === 'declined') {
          // Declining is a real answer, not a no-op: a node whose data no longer
          // qualifies must lose the image it had, or a stale picture survives
          // until the next refresh or network switch.
          if (existing[nodeId] !== undefined) declined.push(nodeId)
          continue
        }

        // A reference-new but field-identical result would re-enter Cytoscape's
        // unbounded image cache for nothing. Every field is compared, not just
        // the image: a hook that keeps the same URL and changes only `opacity`
        // or `fit` is making a real change and must not be skipped.
        if (isSameGraphics(existing[nodeId], outcome)) continue

        entries.push([nodeId, outcome])
      }

      // One write per chunk, so a large batch repaints progressively instead of
      // stalling once at the end.
      if (entries.length > 0) {
        useNodeGraphicsStore.getState().setImages(networkId, entries)
      }
      if (declined.length > 0) {
        useNodeGraphicsStore.getState().clearImages(networkId, declined)
      }

      if (index < targets.length) {
        rafRef.current = requestAnimationFrame(processChunk)
      }
    }

    rafRef.current = requestAnimationFrame(processChunk)
  }

  /**
   * Call every hook and stack their images on the node, sorted by each image's
   * `order` (ties in registration order). A hook returning null adds nothing,
   * so apps that draw different things on the same node compose, and an app
   * that declines leaves the node to the others.
   *
   * Returns `'declined'` only when a hook actually ran and no hook answered
   * with an image. A chain where every hook threw or is disabled returns
   * `'noop'`, so a tripped circuit breaker never erases images the hook
   * produced while healthy.
   */
  const runHooks = (
    activeHooks: RegisteredNodeGraphicsHook[],
    request: NodeGraphicsRequest,
  ): HookOutcome => {
    let answered = false
    const answers: HookLayers[] = []
    for (const hook of activeHooks) {
      // Re-checked per call, not just per flush: a hook that starts failing on
      // node 1 of 100000 must stop being called on node 21, not at the next
      // flush.
      if (degradedRef.current.has(hook.hookId)) continue

      let result
      const startedAt = performance.now()
      try {
        result = hook.render(request)
      } catch (e) {
        noteFailure(hook.hookId, `threw: ${String(e)}`)
        continue
      }
      const elapsed = performance.now() - startedAt
      if (elapsed > SLOW_CALL_MS) {
        noteFailure(hook.hookId, `took ${elapsed.toFixed(0)}ms`)
      }

      let layers
      try {
        layers = resolveLayers(result)
      } catch (e) {
        // Normalization reads properties off an untrusted object, so a throwing
        // getter lands here rather than in the call above. Same treatment: a
        // failure, never an answer, and never an escape from the frame.
        noteFailure(hook.hookId, `returned an unreadable value: ${String(e)}`)
        continue
      }
      answered = true
      answers.push({ hookId: hook.hookId, layers })
    }
    const stacked = stackNodeGraphics(answers)
    if (stacked !== null) return stacked
    return answered ? 'declined' : 'noop'
  }

  /**
   * Count a throw or a slow call, and disable the hook once it exhausts its
   * budget. Without this, a broken hook burns time on every table edit for the
   * rest of the session. Images it already produced are left alone.
   */
  const noteFailure = (hookId: string, detail: string): void => {
    const count = (failuresRef.current.get(hookId) ?? 0) + 1
    failuresRef.current.set(hookId, count)
    if (count >= FAILURE_BUDGET && !degradedRef.current.has(hookId)) {
      degradedRef.current.add(hookId)
      logApp.warn(
        `[nodeGraphics]: disabling render hook ${hookId} after ${count} failures (last: ${detail})`,
      )
    }
  }

  // ── Triggers ───────────────────────────────────────────────────────────────

  // Network switch: nothing queued for the old network is valid.
  useEffect(
    function onNetworkChange() {
      invalidateQueuedWork()
      prevNodeTableRef.current = undefined
      pendingRef.current.clear()
      pendingAllRef.current = true
      schedule()
      // eslint-disable-next-line react-hooks/exhaustive-deps -- schedule/invalidateQueuedWork are stable closures over refs
    },
    [networkId],
  )

  // Hook registered, replaced, or cleared.
  useEffect(
    function onHooksChange() {
      invalidateQueuedWork()

      if (hooks.length === 0) {
        // Drop every image so nodes fall back to their Vizmapper graphics.
        pendingRef.current.clear()
        pendingAllRef.current = false
        useNodeGraphicsStore.getState().clearNetwork(networkId)
        return
      }

      // Prune rather than clear. The hook list changes whenever any app
      // registers, and clearing here would revive a hook the circuit breaker
      // disabled. A re-registered hook gets a fresh hookId, so dropping only
      // ids that are gone still gives it a clean slate.
      const registered = new Set(hooks.map((h) => h.hookId))
      for (const hookId of Array.from(failuresRef.current.keys())) {
        if (!registered.has(hookId)) failuresRef.current.delete(hookId)
      }
      for (const hookId of Array.from(degradedRef.current)) {
        if (!registered.has(hookId)) degradedRef.current.delete(hookId)
      }
      pendingAllRef.current = true
      schedule()
      // eslint-disable-next-line react-hooks/exhaustive-deps -- schedule/invalidateQueuedWork are stable closures over refs
    },
    [hooks, networkId],
  )

  // Table edit. Also covers node creation (a new node is a new row).
  useEffect(
    function onNodeTableChange() {
      if (nodeTable === undefined) return

      const prev = prevNodeTableRef.current
      prevNodeTableRef.current = nodeTable

      // First sighting: the mount effect already queued every node.
      if (prev === undefined || prev === nodeTable) return

      const { changed, removed } = detectRowDelta(nodeTable, prev)

      if (removed.length > 0) {
        // Deleted nodes need their image dropped, never a hook call.
        useNodeGraphicsStore.getState().clearImages(networkId, removed)
      }
      if (changed.length === 0) return

      for (const nodeId of changed) {
        pendingRef.current.add(nodeId)
      }
      schedule()
      // eslint-disable-next-line react-hooks/exhaustive-deps -- schedule is a stable closure over refs
    },
    [nodeTable, networkId],
  )

  // App-driven refresh, for images that depend on the app's own state.
  useEffect(
    function onRefreshRequest() {
      if (refreshToken === undefined) return

      const request = useNodeGraphicsStore.getState().refreshRequests[networkId]
      if (request === undefined) return

      if (request.nodeIds === undefined) {
        pendingAllRef.current = true
      } else {
        for (const nodeId of request.nodeIds) {
          pendingRef.current.add(nodeId)
        }
      }
      // The work now lives in the pending set, so release the request. This is
      // what stops requestRefresh's merge from accumulating node ids forever.
      useNodeGraphicsStore.getState().consumeRefresh(networkId, request.token)
      schedule()
      // eslint-disable-next-line react-hooks/exhaustive-deps -- schedule is a stable closure over refs
    },
    [refreshToken, networkId],
  )

  // Unmount: cancel queued work and drop this network's images, since nothing
  // is left to display them.
  useEffect(
    function onUnmount() {
      return () => {
        invalidateQueuedWork()
        useNodeGraphicsStore.getState().clearNetwork(networkId)
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps -- invalidateQueuedWork is a stable closure over refs
    },
    [networkId],
  )

  return images
}
