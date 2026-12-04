/**
 * framedLoad.ts
 *
 * Adds a large network to Cytoscape.js across animation frames.
 *
 * One `cy.add` of every element, followed by `cy.fit()`, blocks the main
 * thread until the whole network is styled, measured and drawn: 9.2 s for
 * `cy.fit` alone on the mouse network (c2w, `docs/spec/renderer.md`). A framed
 * load adds every node first, then the edges, in steps of `LOAD_STEP`
 * elements. Each frame spends `FRAME_BUDGET_MS` adding.
 *
 * The first `streamedEdges` edges are added like the nodes: each step
 * notifies the renderer, and each frame waits for an animation frame, so
 * they appear as they come. The rest are added without notifying the
 * renderer, and it is notified once, after the last edge. A notified add
 * makes Cytoscape.js re-sort and redraw every element in the next frame, so
 * each notified frame costs more than the last. Until the final
 * notification the renderer draws and hit-tests the nodes and the streamed
 * edges only. Each step styles its held edges inside the budget, so the one
 * draw at the end does not have to. Edge endpoints are left to that draw:
 * adding an edge marks its nodes changed, and the renderer then recomputes
 * every edge of a changed node, so endpoints computed in a step would be
 * computed twice.
 *
 * The frame that first notifies the renderer of edges sets the User Timing
 * mark `EDGES_SHOWN_MARK`; `scripts/bench-full-app.mjs` reports it.
 *
 * The viewport is set from the node coordinates before anything is drawn
 * (`fitToNodePositions`), so no fit has to measure every element first.
 */
import type { Core, ElementDefinition } from 'cytoscape'

import { recordFit } from './useCenterAnchoredResize'
import { type Point, positionExtent } from './viewportRecovery'
import { traceAsFit } from './viewportTrace'

/** Networks with more nodes and edges than this load in frames. */
export const FRAMED_LOAD_MIN_ELEMENTS = 20_000

/** Milliseconds of `cy.add` per frame. */
export const FRAME_BUDGET_MS = 12

/**
 * `streamedEdges` per renderer: edges drawn as they are added during a
 * framed load. config.json's `framedLoadStreamedEdges` replaces both.
 * Chosen by measurement (CyjsRenderer_docs/performance.md, "Edges drawn
 * during the load"): the largest of those measured that kept `done` and
 * the longest task within 10% of holding every edge, on sars2 and mouse.
 * First edges appear 2 s sooner on sars2, 11 s on mouse. The canvas at 5,000 cost sars2 11%
 * more `done`; WebGL at 20,000 cost it 22%.
 */
export const STREAMED_EDGES = { canvas: 2_000, webgl: 5_000 } as const

/** User Timing mark: the first frame whose edges the renderer draws. */
export const EDGES_SHOWN_MARK = 'cyweb:framed-load:edges-shown'

/**
 * User Timing mark: one per release of held edges, the last one included.
 * `detail.edges` is the number of edges the renderer then draws;
 * `detail.streamed`, the edges it drew as they were added.
 */
export const EDGE_RELEASE_MARK = 'cyweb:framed-load:release'

/**
 * When a framed load shows its held edges before the last one is in.
 * - A list of release points. A point above 1 is an edge count; a point in
 *   (0, 1] is a share of the edges. Points among the streamed edges, or at
 *   or past the last edge, are ignored. `[]` releases only at the end.
 * - `{ everyMs }`: a release once `everyMs` has passed since the start of the
 *   frame that adds the first held edge, or since the last release, checked at the end of each frame.
 * The last edge always releases every edge left.
 */
export type EdgeReleaseSchedule =
  | readonly number[]
  | { readonly everyMs: number }

/**
 * `edgeReleases` when config.json's `framedLoadEdgeReleases` is unset:
 * the measured schedule with the smallest load-time cost
 * (CyjsRenderer_docs/performance.md, "Held edges released in steps").
 */
export const EDGE_RELEASES: EdgeReleaseSchedule = [0.25, 0.5]

/** Cytoscape.js 3.34 methods missing from its type definitions. */
interface CoreNotifications {
  /** Turns renderer notifications on or off. */
  notifications(enabled: boolean): void
  /** Tells the renderer that `eventName` happened. */
  notify(eventName: string): void
}

interface PendingStyle {
  /** Applies the stylesheet to the elements whose style is out of date. */
  cleanStyle(): void
}

/** Elements per `cy.add`. The clock is read between two of them. */
export const LOAD_STEP = 250

/** Pixels between the fitted node coordinates and the canvas edge. */
export const FIT_PADDING = 30

export interface LoadProgress {
  readonly added: number
  readonly total: number
  /** Nodes in the load; they are added before any edge. */
  readonly nodes: number
}

export interface FramedLoadOptions {
  /** Replaces `FRAME_BUDGET_MS`. */
  readonly frameBudgetMs?: number
  /** Replaces `LOAD_STEP`. */
  readonly step?: number
  /**
   * Edges drawn as they are added, before the rest are held for one draw at
   * the end. The default, 0, holds every edge.
   */
  readonly streamedEdges?: number
  /** When held edges are shown before the end. The default, `[]`, never. */
  readonly edgeReleases?: EdgeReleaseSchedule
  /**
   * Runs `run` in the next frame. The default is `requestAnimationFrame`
   * while nodes or streamed edges remain, then a new task (`nextTask`).
   */
  readonly nextFrame?: (run: () => void) => void
  /** The clock. The default is `performance.now`. */
  readonly now?: () => number
  /** After each frame, the last one included. */
  readonly onFrame?: (progress: LoadProgress) => void
  /** Once, after the frame that adds the last node, before its `onFrame`. */
  readonly onNodesAdded?: () => void
  /** Once, after the frame that adds the last element, after its `onFrame`. */
  readonly onDone?: () => void
}

export interface FramedLoad {
  /** Stops the load. A frame already requested adds nothing. */
  cancel(): void
}

const defaultNextFrame = (run: () => void): void => {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(run)
  } else {
    setTimeout(run, 0)
  }
}

/**
 * Runs `run` in a new task, without `setTimeout`'s 4 ms floor once nested.
 * An edge frame draws nothing, so it need not wait for an animation frame:
 * a 12 ms frame per 16.7 ms animation frame leaves the main thread idle
 * for a quarter of the load. The browser still handles input and draws
 * between two tasks.
 */
const nextTask = (() => {
  if (typeof MessageChannel !== 'function') {
    return (run: () => void): void => {
      setTimeout(run, 0)
    }
  }
  const channel = new MessageChannel()
  const queue: (() => void)[] = []
  channel.port1.onmessage = () => {
    queue.shift()?.()
  }
  return (run: () => void): void => {
    queue.push(run)
    channel.port2.postMessage(null)
  }
})()

/**
 * The release points of `points` as element counts (nodes first), ascending
 * and distinct. Keeps only points between the streamed edges (`notifiedEnd`
 * elements) and the last edge, both excluded.
 */
const releaseIndexes = (
  points: readonly number[],
  nodes: number,
  edges: number,
  notifiedEnd: number,
): number[] => {
  const indexes = points
    .filter((point) => Number.isFinite(point) && point > 0)
    .map(
      (point) =>
        nodes + (point <= 1 ? Math.round(point * edges) : Math.floor(point)),
    )
    .filter((index) => index > notifiedEnd && index < nodes + edges)
  return [...new Set(indexes)].sort((a, b) => a - b)
}

/**
 * Adds `nodes`, then `edges`, to `cy`. The first frame runs before this
 * returns; each later frame runs in `nextFrame`. A load ends when it is
 * cancelled or `cy` is destroyed.
 */
export const startFramedLoad = (
  cy: Core,
  nodes: readonly ElementDefinition[],
  edges: readonly ElementDefinition[],
  options: FramedLoadOptions = {},
): FramedLoad => {
  const frameBudgetMs = options.frameBudgetMs ?? FRAME_BUDGET_MS
  const step = Math.max(1, options.step ?? LOAD_STEP)
  const total = nodes.length + edges.length
  // Elements added before the first held edge
  const notifiedEnd = Math.min(
    total,
    nodes.length + Math.max(0, Math.floor(options.streamedEdges ?? 0)),
  )
  const nextFrame =
    options.nextFrame ??
    ((run: () => void) =>
      added < notifiedEnd ? defaultNextFrame(run) : nextTask(run))
  const now = options.now ?? (() => performance.now())
  const schedule = options.edgeReleases ?? []
  const everyMs =
    'everyMs' in schedule &&
    Number.isFinite(schedule.everyMs) &&
    schedule.everyMs > 0
      ? schedule.everyMs
      : undefined
  // Elements added at each release point, ascending
  const releasePoints = releaseIndexes(
    'everyMs' in schedule ? [] : schedule,
    nodes.length,
    edges.length,
    notifiedEnd,
  )
  let nextRelease = 0
  // When the first held edge was added, then the last release
  let releasedAt: number | undefined
  let added = 0
  let cancelled = false
  let edgesShown = false

  const markEdgesShown = (): void => {
    if (edgesShown) return
    edgesShown = true
    if (typeof performance.mark === 'function') {
      performance.mark(EDGES_SHOWN_MARK)
    }
  }

  /** The renderer re-sorts, and draws every element added so far. */
  const release = (): void => {
    ;(cy as unknown as CoreNotifications).notify('add')
    markEdgesShown()
    if (typeof performance.mark === 'function') {
      performance.mark(EDGE_RELEASE_MARK, {
        detail: {
          edges: added - nodes.length,
          streamed: notifiedEnd - nodes.length,
        },
      })
    }
  }

  const addStep = (): void => {
    const notified = added < notifiedEnd
    // A step ends at the last node, the last streamed edge and each
    // release point
    const end = Math.min(
      added + step,
      added < nodes.length
        ? nodes.length
        : notified
          ? notifiedEnd
          : (releasePoints[nextRelease] ?? total),
    )
    const slice =
      added < nodes.length
        ? nodes.slice(added, end)
        : edges.slice(added - nodes.length, end - nodes.length)
    if (notified) {
      // One batch per step: the renderer is notified once per step
      cy.batch(() => {
        cy.add(slice as ElementDefinition[])
      })
      if (added >= nodes.length) markEdgesShown()
    } else {
      // Not `cy.batch`: `endBatch` notifies the renderer whether or not
      // notifications are on
      const core = cy as unknown as CoreNotifications
      core.notifications(false)
      try {
        const eles = cy.add(slice as ElementDefinition[])
        ;(eles as unknown as PendingStyle).cleanStyle()
      } finally {
        core.notifications(true)
      }
    }
    added += slice.length
    if (!notified && added === releasePoints[nextRelease] && added < total) {
      nextRelease++
      release()
    }
  }

  const runFrame = (): void => {
    if (cancelled || cy.destroyed()) {
      return
    }
    const hadNodes = added >= nodes.length
    const start = now()
    let time = start
    while (added < total) {
      if (releasedAt === undefined && added >= notifiedEnd) {
        releasedAt = start
      }
      addStep()
      time = now()
      if (time - start >= frameBudgetMs) {
        break
      }
    }
    if (
      everyMs !== undefined &&
      releasedAt !== undefined &&
      added < total &&
      time - releasedAt >= everyMs
    ) {
      releasedAt = time
      release()
    }
    if (!hadNodes && added >= nodes.length) {
      options.onNodesAdded?.()
    }
    options.onFrame?.({ added, total, nodes: nodes.length })
    if (added < total) {
      nextFrame(runFrame)
    } else {
      // The last release: every held edge left
      if (total > notifiedEnd) release()
      options.onDone?.()
    }
  }

  runFrame()
  return {
    cancel: () => {
      cancelled = true
    },
  }
}

/**
 * Sets the viewport so every node position in `nodes` fits the canvas, with
 * `padding` pixels to spare. Node sizes and labels are not counted, so no
 * element has to be measured.
 *
 * On a canvas below MIN_FIT_SIZE (a tab loaded in the background, 24 px wide
 * or 0 x 0) the fit is redone from the same positions on the first resize to a
 * laid-out size, unless the camera moved since (recordFit), and this returns
 * true. Returns false, leaving the viewport alone, when the nodes have no
 * extent (one node, or all at one point) or a laid-out canvas is smaller than
 * the padding.
 */
export const fitToNodePositions = (
  cy: Core,
  nodes: readonly ElementDefinition[],
  padding: number = FIT_PADDING,
): boolean =>
  fitToPositions(
    cy,
    nodes.map((node) => node.position ?? { x: 0, y: 0 }),
    padding,
  )

/**
 * `fitToNodePositions` for bare positions, such as a view model's nodeViews.
 * Non-finite positions are skipped.
 */
export const fitToPositions = (
  cy: Core,
  positions: Iterable<Point>,
  padding: number = FIT_PADDING,
): boolean => {
  // Kept for the redo: the iterable may be single-use
  const points = Array.from(positions)
  const extent = positionExtent(points)
  // No node, or every node at one point
  if (extent === null || !(extent.x2 > extent.x1 || extent.y2 > extent.y1)) {
    return false
  }
  const { x1: minX, y1: minY, x2: maxX, y2: maxY } = extent
  const width = cy.width()
  const height = cy.height()
  const fitted = Math.min(
    (width - 2 * padding) / (maxX - minX),
    (height - 2 * padding) / (maxY - minY),
    cy.maxZoom(),
  )
  // False for no canvas, or a canvas smaller than the padding
  const applied = Number.isFinite(fitted) && fitted > 0
  if (applied) {
    const zoom = Math.max(fitted, cy.minZoom())
    traceAsFit(cy, () =>
      cy.viewport({
        zoom,
        pan: {
          x: width / 2 - (zoom * (minX + maxX)) / 2,
          y: height / 2 - (zoom * (minY + maxY)) / 2,
        },
      }),
    )
  }
  const deferred = recordFit(cy, () => {
    fitToPositions(cy, points, padding)
  })
  return applied || deferred
}
