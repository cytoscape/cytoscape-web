/**
 * framedLoad.ts
 *
 * Adds a large network to Cytoscape.js across animation frames (Q-35).
 *
 * One `cy.add` of every element, followed by `cy.fit()`, blocks the main
 * thread until the whole network is styled, measured and drawn: 9.2 s for
 * `cy.fit` alone on the mouse network (c2w, `docs/spec/renderer.md`). A framed
 * load adds every node first, then the edges, in steps of `LOAD_STEP`
 * elements. Each frame spends at least `FRAME_BUDGET_MS` adding, and adds at
 * least `LOAD_GROWTH` times the elements already drawn: Cytoscape.js redraws
 * every element after each frame that adds some, so fixed-size frames cost a
 * number of full draws that grows with the network. c2w measured 12 ms frames
 * with no growth share at 146.2 s for the mouse load, 20.7 s with it.
 *
 * The viewport is set from the node coordinates before anything is drawn
 * (`fitToNodePositions`), so no fit has to measure every element first.
 */
import type { Core, ElementDefinition } from 'cytoscape'

/** Networks with more nodes and edges than this load in frames. */
export const FRAMED_LOAD_MIN_ELEMENTS = 20_000

/** Milliseconds of `cy.add` per frame. `LOAD_GROWTH` can make a frame longer. */
export const FRAME_BUDGET_MS = 12

/** A frame adds at least this share of the elements already drawn. */
export const LOAD_GROWTH = 0.5

/** Elements per `cy.add`. The clock is read between two of them. */
export const LOAD_STEP = 250

/** Pixels between the fitted node coordinates and the canvas edge. */
export const FIT_PADDING = 30

export interface LoadProgress {
  readonly added: number
  readonly total: number
}

export interface FramedLoadOptions {
  /** Replaces `FRAME_BUDGET_MS`. */
  readonly frameBudgetMs?: number
  /** Replaces `LOAD_GROWTH`. */
  readonly loadGrowth?: number
  /** Replaces `LOAD_STEP`. */
  readonly step?: number
  /** Runs `run` in the next frame. The default is `requestAnimationFrame`. */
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
  const loadGrowth = options.loadGrowth ?? LOAD_GROWTH
  const step = Math.max(1, options.step ?? LOAD_STEP)
  const nextFrame = options.nextFrame ?? defaultNextFrame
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
    // One batch per step, so the budget includes the styling that ends it
    cy.batch(() => {
      cy.add(slice as ElementDefinition[])
    })
    added += slice.length
  }

  const runFrame = (): void => {
    if (cancelled || cy.destroyed()) {
      return
    }
    const hadNodes = added >= nodes.length
    const start = now()
    const atLeast = added * (1 + loadGrowth)
    while (added < total) {
      addStep()
      if (added >= atLeast && now() - start >= frameBudgetMs) {
        break
      }
    }
    if (!hadNodes && added >= nodes.length) {
      options.onNodesAdded?.()
    }
    options.onFrame?.({ added, total })
    if (added < total) {
      nextFrame(runFrame)
    } else {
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
 * element has to be measured. Returns false, leaving the viewport alone, when
 * the canvas has no size or the nodes have no extent.
 */
export const fitToNodePositions = (
  cy: Core,
  nodes: readonly ElementDefinition[],
  padding: number = FIT_PADDING,
): boolean => {
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const node of nodes) {
    const x = node.position?.x ?? 0
    const y = node.position?.y ?? 0
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  const width = cy.width()
  const height = cy.height()
  // No node, or every node at one point
  if (!(maxX > minX || maxY > minY)) {
    return false
  }
  const fitted = Math.min(
    (width - 2 * padding) / (maxX - minX),
    (height - 2 * padding) / (maxY - minY),
    cy.maxZoom(),
  )
  // No canvas, or a canvas smaller than the padding
  if (!Number.isFinite(fitted) || fitted <= 0) {
    return false
  }
  const zoom = Math.max(fitted, cy.minZoom())
  cy.viewport({
    zoom,
    pan: {
      x: width / 2 - (zoom * (minX + maxX)) / 2,
      y: height / 2 - (zoom * (minY + maxY)) / 2,
    },
  })
  return true
}
