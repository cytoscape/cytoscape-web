/**
 * framedLoad.ts
 *
 * Adds a large network to Cytoscape.js across animation frames (Q-35).
 *
 * One `cy.add` of every element, followed by `cy.fit()`, blocks the main
 * thread until the whole network is styled, measured and drawn: 9.2 s for
 * `cy.fit` alone on the mouse network (c2w, `docs/spec/renderer.md`). A framed
 * load adds every node first, then the edges, in steps of `LOAD_STEP`
 * elements. Each frame spends `FRAME_BUDGET_MS` adding.
 *
 * Edges are added without notifying the renderer, and it is notified once,
 * after the last edge (Q-39). A notified add makes Cytoscape.js re-sort and
 * redraw every element in the next frame, so each frame cost more than the
 * last. Until that notification the renderer draws and hit-tests the nodes
 * only. Each step styles its edges inside the budget, so the one draw at the
 * end does not have to. Edge endpoints are left to that draw: adding an edge
 * marks its nodes changed, and the renderer then recomputes every edge of a
 * changed node, so endpoints computed in a step would be computed twice.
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
   * Runs `run` in the next frame. The default is `requestAnimationFrame`
   * while nodes remain, then a new task (`nextTask`).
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
  const nextFrame =
    options.nextFrame ??
    ((run: () => void) =>
      added < nodes.length ? defaultNextFrame(run) : nextTask(run))
  const now = options.now ?? (() => performance.now())
  const total = nodes.length + edges.length
  let added = 0
  let cancelled = false

  const addStep = (): void => {
    const slice =
      added < nodes.length
        ? nodes.slice(added, Math.min(added + step, nodes.length))
        : edges.slice(
            added - nodes.length,
            Math.min(added - nodes.length + step, edges.length),
          )
    if (added < nodes.length) {
      // One batch per step: the renderer is notified once per step
      cy.batch(() => {
        cy.add(slice as ElementDefinition[])
      })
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
  }

  /** The renderer re-sorts, and draws every element once. */
  const showEdges = (): void => {
    if (edges.length > 0) {
      ;(cy as unknown as CoreNotifications).notify('add')
    }
  }

  const runFrame = (): void => {
    if (cancelled || cy.destroyed()) {
      return
    }
    const hadNodes = added >= nodes.length
    const start = now()
    while (added < total) {
      addStep()
      if (now() - start >= frameBudgetMs) {
        break
      }
    }
    if (!hadNodes && added >= nodes.length) {
      options.onNodesAdded?.()
    }
    options.onFrame?.({ added, total, nodes: nodes.length })
    if (added < total) {
      nextFrame(runFrame)
    } else {
      showEdges()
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
