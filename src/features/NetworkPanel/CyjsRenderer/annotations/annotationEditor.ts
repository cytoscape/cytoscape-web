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
  createAnnotation,
} from '../../../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../../../data/hooks/stores/AnnotationStore'
import {
  type Annotation,
  type AnnotationUpdate,
  type ArrowEnd,
  updateAnnotations,
} from '../../../../models/AnnotationModel'
import type { IdType } from '../../../../models/IdType'
import type { AnnotationCreateMode } from '../../../../models/StoreModel/AnnotationStoreModel'
import {
  angleAt,
  arrowAnchorAt,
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
  /** Asks for an image URL to place, centred on a network point. */
  readonly onRequestImage: (point: Point) => void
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
  onRequestImage,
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

  // --- Create mode (Q-18) ---------------------------------------------------

  const creating = (): AnnotationCreateMode | undefined =>
    readOnly() ? undefined : useAnnotationStore.getState().creating
  const setCreating = (mode: AnnotationCreateMode | undefined): void =>
    useAnnotationStore.getState().setCreating(mode)

  /** The pointer, in network units, while an arrow waits for its target. */
  let pointer: Point | undefined
  /** A right press that cancelled a create swallows its `contextmenu`. */
  let swallowMenu = false

  const centre = (b: Box): Point => ({
    x: b.x + b.width / 2,
    y: b.y + b.height / 2,
  })

  /** The centre of the node under `p`, or `undefined`. */
  const nodeCentreAt = (p: Point): Point | undefined => {
    const renderer = (cy as any).renderer?.()
    if (typeof renderer?.findNearestElement === 'function') {
      const el = renderer.findNearestElement(p.x, p.y, true, false)
      if (el != null && typeof el.isNode === 'function' && el.isNode()) {
        return { ...el.position() }
      }
      return undefined
    }
    const nodes = cy.nodes().filter((n) => {
      const b = n.boundingBox()
      return p.x >= b.x1 && p.x <= b.x2 && p.y >= b.y1 && p.y <= b.y2
    })
    const top = nodes[nodes.length - 1]
    return top === undefined ? undefined : { ...top.position() }
  }

  /**
   * Where an arrow ends for a click at `p`: an annotation under it, else a
   * node, else the point (Desktop `InputHandlerGlassPane.java:1467-1494`).
   */
  const arrowEndAt = (p: Point, source: string): ArrowEnd => {
    const hit = arrowAnchorAt(layers.annotations(), layers.boxes(), p, source)
    if (hit !== undefined) return { kind: 'annotation', uuid: hit }
    const node = nodeCentreAt(p)
    if (node !== undefined) return { kind: 'node', ...node }
    return { kind: 'point', ...p }
  }

  const endPoint = (end: ArrowEnd): Point | undefined => {
    if (end.kind !== 'annotation') return { x: end.x, y: end.y }
    const box = layers.boxes().get(end.uuid.toLowerCase())
    return box === undefined ? undefined : centre(box)
  }

  /** Shows the store's list, now holding the new annotation. */
  const refresh = (): void => {
    layers.setAnnotations(useAnnotationStore.getState().get(networkId()))
    layers.redraw()
  }

  const drawArrowPreview = (): void => {
    const mode = creating()
    if (mode?.type !== 'Arrow' || mode.source === undefined) return
    const box = layers.boxes().get(mode.source.toLowerCase())
    if (box === undefined) return
    rect(toScreen(box), {
      fill: 'none',
      stroke: SELECTION_COLOR,
      'stroke-dasharray': '4 3',
      'data-arrow-source': mode.source,
    })
    if (pointer === undefined) return
    const from = toScreen({ ...centre(box), width: 0, height: 0 })
    const to = toScreen({ ...pointer, width: 0, height: 0 })
    const line = document.createElementNS(SVG_NS, 'line')
    line.setAttribute('x1', String(from.x))
    line.setAttribute('y1', String(from.y))
    line.setAttribute('x2', String(to.x))
    line.setAttribute('y2', String(to.y))
    line.setAttribute('stroke', SELECTION_COLOR)
    line.setAttribute('data-arrow-preview', 'true')
    svg.appendChild(line)
  }

  /**
   * A press while a create is pending. Every press is taken: a left click
   * places the annotation, a right click cancels (Desktop
   * `AnnotationMediator.java:251-268`).
   */
  const onCreatePress = (
    event: MouseEvent,
    mode: AnnotationCreateMode,
  ): void => {
    stop(event)
    if (event.button === 2) {
      swallowMenu = true
      setCreating(undefined)
      return
    }
    if (event.button !== 0) return
    const p = toModel(event)
    const id = networkId()
    switch (mode.type) {
      case 'Shape':
      case 'Text':
      case 'BoundedText':
        setCreating(undefined)
        createAnnotation(id, { type: mode.type, x: p.x, y: p.y })
        refresh()
        return
      case 'Image':
        setCreating(undefined)
        onRequestImage(p)
        return
      case 'Arrow': {
        if (mode.source === undefined) {
          // The first click must land on an annotation; elsewhere it does
          // nothing (Desktop `AddAnnotationTask.java:88-90`).
          const source = arrowAnchorAt(layers.annotations(), layers.boxes(), p)
          if (source !== undefined) {
            pointer = p
            setCreating({ type: 'Arrow', source })
          }
          return
        }
        const target = arrowEndAt(p, mode.source)
        const from = layers.boxes().get(mode.source.toLowerCase())
        const to = endPoint(target) ?? p
        const start = from === undefined ? to : centre(from)
        setCreating(undefined)
        createAnnotation(id, {
          type: 'Arrow',
          source: mode.source,
          target,
          x: Math.min(start.x, to.x),
          y: Math.min(start.y, to.y),
        })
        refresh()
        return
      }
    }
  }

  const onPointerMove = (event: MouseEvent): void => {
    const mode = creating()
    if (mode?.type !== 'Arrow' || mode.source === undefined) return
    pointer = toModel(event)
    drawOverlay()
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || creating() === undefined) return
    event.stopPropagation()
    setCreating(undefined)
  }

  /** Crosshair while a create is pending, as Desktop. */
  const updateCursor = (): void => {
    container.style.cursor = creating() === undefined ? '' : 'crosshair'
  }

  const drawOverlay = (): void => {
    while (svg.firstChild !== null) svg.removeChild(svg.firstChild)
    drawArrowPreview()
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
    swallowMenu = false
    const mode = creating()
    if (mode !== undefined && state === undefined) {
      onCreatePress(event, mode)
      return
    }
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

  /** Double-click opens the properties editor (Desktop: Appearance tab). */
  const onDoubleClick = (event: MouseEvent): void => {
    if (!active() || creating() !== undefined) return
    const hit = hitTest(
      layers.annotations(),
      layers.boxes(),
      toModel(event),
      elementAt,
    )
    if (hit === undefined) return
    stop(event)
    select([hit])
    useAnnotationStore.getState().setPropertiesOpen(true)
  }

  const onContextMenuEvent = (event: MouseEvent): void => {
    const pending = menuPending
    menuPending = false
    if (swallowMenu) {
      swallowMenu = false
      stop(event)
      return
    }
    if (!pending || !active()) return
    stop(event)
    onContextMenu({ top: event.clientY, left: event.clientX })
  }

  container.addEventListener('mousedown', onMouseDown, true)
  container.addEventListener('contextmenu', onContextMenuEvent, true)
  container.addEventListener('mousemove', onPointerMove)
  container.addEventListener('dblclick', onDoubleClick, true)
  window.addEventListener('keydown', onKeyDown, true)
  layers.setAfterPaint(drawOverlay)
  const unsubscribe = useAnnotationStore.subscribe((next, prev) => {
    if (next.creating !== prev.creating) {
      if (next.creating?.source === undefined) pointer = undefined
      updateCursor()
    }
    if (
      next.editing !== prev.editing ||
      next.creating !== prev.creating ||
      next.selected[networkId()] !== prev.selected[networkId()]
    ) {
      drawOverlay()
    }
  })
  updateCursor()
  drawOverlay()

  return {
    dispose() {
      finish()
      unsubscribe()
      layers.setAfterPaint(undefined)
      container.removeEventListener('mousedown', onMouseDown, true)
      container.removeEventListener('contextmenu', onContextMenuEvent, true)
      container.removeEventListener('mousemove', onPointerMove)
      container.removeEventListener('dblclick', onDoubleClick, true)
      window.removeEventListener('keydown', onKeyDown, true)
      container.style.cursor = ''
      svg.remove()
    },
  }
}
