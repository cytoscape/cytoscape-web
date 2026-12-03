// Canvas editing of annotations while Annotate mode is on (annotation design
// decisions 6 and 7). The canvas layers keep drawing; this module adds an SVG
// overlay for selection outlines and handles, and does its own hit testing.
//
// It listens on the Cytoscape container in the capture phase, so a press on an
// annotation or a handle never reaches Cytoscape (no node drag, pan or box
// select starts under it). Presses elsewhere pass through: a drag on empty
// canvas still pans, a click on a node still selects it. A node or edge drawn
// over a background annotation takes the press, as in Desktop.

import type { Core } from 'cytoscape'

import {
  AnnotationEditLabel,
  applyAnnotationUpdates,
} from '../../../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../../../data/hooks/stores/AnnotationStore'
import {
  type Annotation,
  type AnnotationUpdate,
  updateAnnotations,
} from '../../../../models/AnnotationModel'
import type { IdType } from '../../../../models/IdType'
import {
  angleAt,
  type Boxes,
  type Handle,
  HANDLE_SIZE,
  handlePoints,
  HANDLES,
  hitTest,
  insideRect,
  moveUpdates,
  type Point,
  pressTarget,
  resizedBox,
  resizeUpdates,
  rotateUpdates,
  unionBox,
} from './annotationEditing'
import type { AnnotationLayers } from './annotationLayers'
import type { Box } from './annotationPainter'

const SVG_NS = 'http://www.w3.org/2000/svg'
const SELECTION_COLOR = '#1976d2'

/** `data-testid` of the overlay; e2e specs read the selection from it. */
export const ANNOTATION_OVERLAY_TESTID = 'annotation-edit-overlay'

export interface AnnotationEditorOptions {
  readonly cy: Core
  readonly layers: AnnotationLayers
  /** The network this renderer draws. */
  readonly networkId: () => IdType
  /** Edits are off in a read-only view. */
  readonly readOnly: () => boolean
  /** Opens the annotation context menu at a viewport position. */
  readonly onContextMenu: (anchor: { top: number; left: number }) => void
}

export interface AnnotationEditor {
  dispose(): void
}

type Drag =
  | { kind: 'move'; start: Point; moved: boolean; hit: string }
  | { kind: 'resize'; start: Point; handle: Handle; union: Box }
  | { kind: 'rotate'; start: Point; union: Box }
  | { kind: 'band'; start: Point; end: Point; base: readonly string[] }

interface DragState {
  drag: Drag
  list: readonly Annotation[]
  boxes: Boxes
  selection: readonly string[]
  updates: AnnotationUpdate[]
}

export const createAnnotationEditor = ({
  cy,
  layers,
  networkId,
  readOnly,
  onContextMenu,
}: AnnotationEditorOptions): AnnotationEditor => {
  const container = cy.container()
  if (container === null) {
    return { dispose: () => undefined }
  }

  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('data-testid', ANNOTATION_OVERLAY_TESTID)
  Object.assign(svg.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    zIndex: '3',
    overflow: 'visible',
  })
  container.appendChild(svg)

  const active = (): boolean =>
    useAnnotationStore.getState().editing && !readOnly()
  const selection = (): readonly string[] =>
    useAnnotationStore.getState().selected[networkId()] ?? []
  const select = (uuids: readonly string[]): void =>
    useAnnotationStore.getState().setSelected(networkId(), uuids)

  const toModel = (event: MouseEvent): Point => {
    const rect = container.getBoundingClientRect()
    const pan = cy.pan()
    const zoom = cy.zoom()
    return {
      x: (event.clientX - rect.left - pan.x) / zoom,
      y: (event.clientY - rect.top - pan.y) / zoom,
    }
  }
  const toScreen = (b: Box): Box => {
    const pan = cy.pan()
    const zoom = cy.zoom()
    return {
      x: b.x * zoom + pan.x,
      y: b.y * zoom + pan.y,
      width: b.width * zoom,
      height: b.height * zoom,
    }
  }

  /**
   * Whether a node, edge or label lies under the model point `p`. Asks the
   * canvas renderer, which tests shapes and labels as a click does; falls back
   * to node bounding boxes when the renderer lacks the method.
   */
  const elementAt = (p: Point): boolean => {
    const renderer = (cy as any).renderer?.()
    if (typeof renderer?.findNearestElement === 'function') {
      return renderer.findNearestElement(p.x, p.y, true, false) != null
    }
    return cy.elements().some((el) => {
      const b = el.boundingBox()
      return p.x >= b.x1 && p.x <= b.x2 && p.y >= b.y1 && p.y <= b.y2
    })
  }

  let state: DragState | undefined

  const rect = (b: Box, attrs: Record<string, string>): SVGRectElement => {
    const el = document.createElementNS(SVG_NS, 'rect')
    el.setAttribute('x', String(b.x))
    el.setAttribute('y', String(b.y))
    el.setAttribute('width', String(Math.max(0, b.width)))
    el.setAttribute('height', String(Math.max(0, b.height)))
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
    svg.appendChild(el)
    return el
  }

  const drawOverlay = (): void => {
    while (svg.firstChild !== null) svg.removeChild(svg.firstChild)
    if (!active()) {
      svg.removeAttribute('data-selected')
      return
    }
    const selected = selection()
    svg.setAttribute('data-selected', selected.join(','))
    const boxes = layers.boxes()
    for (const uuid of selected) {
      const box = boxes.get(uuid.toLowerCase())
      if (box !== undefined) {
        rect(toScreen(box), {
          fill: 'none',
          stroke: SELECTION_COLOR,
          'stroke-dasharray': '4 3',
          'data-annotation': uuid,
        })
      }
    }
    const union = unionBox(boxes, selected)
    if (union !== undefined) {
      const points = handlePoints(toScreen(union))
      for (const h of HANDLES) {
        rect(
          {
            x: points[h].x - HANDLE_SIZE / 2,
            y: points[h].y - HANDLE_SIZE / 2,
            width: HANDLE_SIZE,
            height: HANDLE_SIZE,
          },
          {
            fill: '#fff',
            stroke: SELECTION_COLOR,
            'data-handle': h,
          },
        )
      }
    }
    if (state?.drag.kind === 'band') {
      const { start, end } = state.drag
      rect(
        toScreen({
          x: Math.min(start.x, end.x),
          y: Math.min(start.y, end.y),
          width: Math.abs(end.x - start.x),
          height: Math.abs(end.y - start.y),
        }),
        {
          fill: 'rgba(25,118,210,0.1)',
          stroke: SELECTION_COLOR,
          'data-band': 'true',
        },
      )
    }
  }

  /** Shows `updates` applied to the list the drag started from. */
  const preview = (updates: AnnotationUpdate[]): void => {
    if (state === undefined) return
    state.updates = updates
    const result = updateAnnotations(state.list, updates)
    layers.setAnnotations(result.ok ? result.annotations : state.list)
    layers.redraw()
  }

  const stop = (event: Event): void => {
    event.preventDefault()
    event.stopPropagation()
  }

  const onMouseMove = (event: MouseEvent): void => {
    if (state === undefined) return
    const p = toModel(event)
    const { drag } = state
    const dx = p.x - drag.start.x
    const dy = p.y - drag.start.y
    switch (drag.kind) {
      case 'move':
        if (dx !== 0 || dy !== 0) drag.moved = true
        preview(moveUpdates(state.list, state.selection, dx, dy))
        break
      case 'resize': {
        const to = resizedBox(drag.union, drag.handle, dx, dy, event.shiftKey)
        preview(
          resizeUpdates(
            state.list,
            state.boxes,
            state.selection,
            drag.union,
            to,
          ),
        )
        break
      }
      case 'rotate': {
        const c = {
          x: drag.union.x + drag.union.width / 2,
          y: drag.union.y + drag.union.height / 2,
        }
        const angle = angleAt(c, p) - angleAt(c, drag.start)
        preview(rotateUpdates(state.list, state.boxes, state.selection, angle))
        break
      }
      case 'band':
        drag.end = p
        drawOverlay()
        break
    }
  }

  const finish = (): void => {
    window.removeEventListener('mousemove', onMouseMove, true)
    window.removeEventListener('mouseup', onMouseUp, true)
    const ended = state
    state = undefined
    if (ended === undefined) return
    const id = networkId()
    const { drag } = ended
    if (drag.kind === 'band') {
      const band = {
        x: Math.min(drag.start.x, drag.end.x),
        y: Math.min(drag.start.y, drag.end.y),
        width: Math.abs(drag.end.x - drag.start.x),
        height: Math.abs(drag.end.y - drag.start.y),
      }
      const inside = insideRect(ended.list, ended.boxes, band)
      select([...new Set([...drag.base, ...inside])])
      drawOverlay()
      return
    }
    if (drag.kind === 'move' && !drag.moved) {
      // A click without a drag on one of several selected selects it alone.
      if (ended.selection.length > 1) select([drag.hit])
      return
    }
    const label =
      drag.kind === 'move'
        ? AnnotationEditLabel.Move
        : drag.kind === 'resize'
          ? AnnotationEditLabel.Resize
          : AnnotationEditLabel.Rotate
    applyAnnotationUpdates(id, label, ended.updates)
    // Back to the store's list: the edit landed there, or it was rejected.
    layers.setAnnotations(useAnnotationStore.getState().get(id))
    layers.redraw()
  }

  const onMouseUp = (event: MouseEvent): void => {
    if (state !== undefined) {
      onMouseMove(event)
    }
    finish()
  }

  const begin = (drag: Drag, selected: readonly string[]): void => {
    state = {
      drag,
      list: layers.annotations(),
      boxes: layers.boxes(),
      selection: selected,
      updates: [],
    }
    window.addEventListener('mousemove', onMouseMove, true)
    window.addEventListener('mouseup', onMouseUp, true)
  }

  // A press that lands on an annotation, from a right button, opens the menu
  // on the following `contextmenu` event.
  let menuPending = false

  const onMouseDown = (event: MouseEvent): void => {
    // A right press released outside the container leaves no `contextmenu`
    // here; each press starts afresh.
    menuPending = false
    if (!active() || state !== undefined) return
    // The canvas takes the keyboard (Delete) even though the press is
    // swallowed: a toolbar button keeps focus otherwise.
    const focused = document.activeElement
    if (focused instanceof HTMLElement && !container.contains(focused)) {
      focused.blur()
    }
    const p = toModel(event)
    const list = layers.annotations()
    const boxes = layers.boxes()
    const selected = selection()
    const additive = event.shiftKey || event.metaKey || event.ctrlKey

    if (event.button === 2) {
      const hit = hitTest(list, boxes, p, elementAt)
      menuPending = hit !== undefined
      if (hit === undefined) return
      if (!selected.some((u) => u.toLowerCase() === hit.toLowerCase())) {
        select([hit])
      }
      stop(event)
      return
    }
    if (event.button !== 0) return

    const target = pressTarget(list, boxes, selected, p, cy.zoom(), elementAt)
    if (target?.kind === 'handle') {
      stop(event)
      const { handle, union } = target
      begin(
        event.metaKey || event.ctrlKey
          ? { kind: 'rotate', start: p, union }
          : { kind: 'resize', start: p, handle, union },
        selected,
      )
      return
    }

    const hit = target?.uuid
    if (hit !== undefined) {
      stop(event)
      const isSelected = selected.some(
        (u) => u.toLowerCase() === hit.toLowerCase(),
      )
      if (additive) {
        select(
          isSelected
            ? selected.filter((u) => u.toLowerCase() !== hit.toLowerCase())
            : [...selected, hit],
        )
        return
      }
      const moving = isSelected ? selected : [hit]
      if (!isSelected) select(moving)
      begin({ kind: 'move', start: p, moved: false, hit }, moving)
      return
    }

    if (additive) {
      stop(event)
      begin({ kind: 'band', start: p, end: p, base: selected }, selected)
      return
    }
    // Empty canvas: drop the annotation selection and let Cytoscape pan.
    if (selected.length > 0) select([])
  }

  const onContextMenuEvent = (event: MouseEvent): void => {
    const pending = menuPending
    menuPending = false
    if (!pending || !active()) return
    stop(event)
    onContextMenu({ top: event.clientY, left: event.clientX })
  }

  container.addEventListener('mousedown', onMouseDown, true)
  container.addEventListener('contextmenu', onContextMenuEvent, true)
  layers.setAfterPaint(drawOverlay)
  const unsubscribe = useAnnotationStore.subscribe((next, prev) => {
    if (
      next.editing !== prev.editing ||
      next.selected[networkId()] !== prev.selected[networkId()]
    ) {
      drawOverlay()
    }
  })
  drawOverlay()

  return {
    dispose() {
      finish()
      unsubscribe()
      layers.setAfterPaint(undefined)
      container.removeEventListener('mousedown', onMouseDown, true)
      container.removeEventListener('contextmenu', onContextMenuEvent, true)
      svg.remove()
    },
  }
}
