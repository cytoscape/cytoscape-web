// Canvas editing of annotations. The canvas layers keep drawing, so editing
// adds no second renderer; this module adds an SVG overlay for selection outlines
// and handles, an inline text box, and does its own hit testing. There is no
// Annotate mode (once a toggle, now removed): the editor is always on
// outside a read-only view.
//
// It listens on the Cytoscape container in the capture phase, so a press on a
// foreground annotation, a selected annotation or a handle never reaches
// Cytoscape (no node drag, pan or box select starts under it). Presses
// elsewhere pass through and clear the annotation selection: a drag on empty
// canvas still pans, a click on a node still selects it. An unselected
// background annotation lets the press through too, so a drag over a large
// background box pans; a click on it without a drag selects it.

import type { Core } from 'cytoscape'

import {
  AnnotationEditLabel,
  applyAnnotationUpdates,
  createAnnotation,
  setAnnotationText,
} from '../../../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../../../data/hooks/stores/AnnotationStore'
import {
  type Annotation,
  AnnotationType,
  type AnnotationUpdate,
  type ArrowEnd,
  CREATABLE_TYPES,
  DEFAULT_SIZE,
  DEFAULT_STYLES,
  DEFAULT_TEXT,
  getAnnotation,
  updateAnnotations,
} from '../../../../models/AnnotationModel'
import type { IdType } from '../../../../models/IdType'
import type { AnnotationCreateMode } from '../../../../models/StoreModel/AnnotationStoreModel'
import {
  angleAt,
  ARROW_HIT_REACH,
  arrowAnchorAt,
  type Boxes,
  canRotate,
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
  ROTATE_HANDLE_OFFSET,
  ROTATE_HANDLE_RADIUS,
  rotateUpdates,
  unionBox,
} from './annotationEditing'
import type { AnnotationLayers } from './annotationLayers'
import { type Box, textLines } from './annotationPainter'

const SVG_NS = 'http://www.w3.org/2000/svg'
const SELECTION_COLOR = '#1976d2'
const INVALID_COLOR = '#d32f2f'

/** `data-testid` of the overlay; e2e specs read the selection from it. */
export const ANNOTATION_OVERLAY_TESTID = 'annotation-edit-overlay'

/** `data-testid` of the inline text box of a Text or Bounded Text. */
export const ANNOTATION_TEXT_EDITOR_TESTID = 'annotation-text-editor'

/**
 * Pointer travel, in screen pixels, under which a press and release are a
 * click: a create keeps its default size, a background annotation is selected.
 */
const CLICK_SLOP = 4

/** Desktop joins lines with the two characters `\n`. */
const fromLines = (text: string): string => text.replace(/\r?\n/g, '\\n')
const toLines = (text: string): string => textLines(text).join('\n')

const sameUuid = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase()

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

type TextType = 'Text' | 'BoundedText'

/** What the inline text box writes when it commits. */
type TextTarget =
  | {
      kind: 'new'
      type: TextType
      x: number
      y: number
      width?: number
      height?: number
    }
  | { kind: 'existing'; type: TextType; uuid: string }

interface TextEdit {
  el: HTMLTextAreaElement
  target: TextTarget
  /** Font size in network units; the box scales it by the zoom. */
  fontSize: number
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

  const active = (): boolean => !readOnly()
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

  // --- Create mode ---------------------------------------------------

  const creating = (): AnnotationCreateMode | undefined =>
    readOnly() ? undefined : useAnnotationStore.getState().creating
  const setCreating = (mode: AnnotationCreateMode | undefined): void =>
    useAnnotationStore.getState().setCreating(mode)

  /** The pointer, in network units, while an arrow waits for its target. */
  let pointer: Point | undefined
  /** The annotation under the pointer an arrow create can start or end on. */
  let hover: string | undefined
  /** The box a Shape or Bounded Text create is dragging out. */
  let draw:
    | { type: 'Shape' | 'BoundedText'; start: Point; end: Point }
    | undefined
  /** The open inline text box. */
  let textEdit: TextEdit | undefined
  /** A right press that cancelled a create swallows its `contextmenu`. */
  let swallowMenu = false

  const centre = (b: Box): Point => ({
    x: b.x + b.width / 2,
    y: b.y + b.height / 2,
  })

  /** The centre and id of the node under `p`, or `undefined`. */
  const nodeCentreAt = (
    p: Point,
  ): { nodeId: string; x: number; y: number } | undefined => {
    const renderer = (cy as any).renderer?.()
    if (typeof renderer?.findNearestElement === 'function') {
      const el = renderer.findNearestElement(p.x, p.y, true, false)
      if (el != null && typeof el.isNode === 'function' && el.isNode()) {
        return { nodeId: el.id(), ...el.position() }
      }
      return undefined
    }
    const nodes = cy.nodes().filter((n) => {
      const b = n.boundingBox()
      return p.x >= b.x1 && p.x <= b.x2 && p.y >= b.y1 && p.y <= b.y2
    })
    const top = nodes[nodes.length - 1]
    return top === undefined
      ? undefined
      : { nodeId: top.id(), ...top.position() }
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

  // --- Inline text box -----------------------------------------------

  /** Puts the text box over its annotation at the current pan and zoom. */
  const placeTextEditor = (): void => {
    if (textEdit === undefined) return
    const { el, target, fontSize } = textEdit
    const zoom = cy.zoom()
    const model: Box | undefined =
      target.kind === 'existing'
        ? layers.boxes().get(target.uuid.toLowerCase())
        : {
            x: target.x,
            y: target.y,
            width:
              target.type === 'BoundedText'
                ? (target.width ?? DEFAULT_SIZE.BoundedText.width)
                : 0,
            height:
              target.type === 'BoundedText'
                ? (target.height ?? DEFAULT_SIZE.BoundedText.height)
                : 0,
          }
    if (model === undefined) return
    const box = toScreen(model)
    const lines = el.value.split('\n')
    const longest = Math.max(...lines.map((line) => line.length))
    el.style.left = `${box.x}px`
    el.style.top = `${box.y}px`
    el.style.fontSize = `${Math.max(8, fontSize * zoom)}px`
    if (target.type === 'BoundedText') {
      el.style.width = `${Math.max(60, box.width)}px`
      el.style.height = `${Math.max(24, box.height)}px`
    } else {
      // A Text annotation has no box: the text box grows with what is typed.
      el.style.width = `${Math.max(6, longest + 2)}ch`
      el.rows = lines.length
    }
  }

  const closeTextEditor = (): void => {
    const edit = textEdit
    // Cleared first: removing a focused element can fire `blur`.
    textEdit = undefined
    edit?.el.remove()
  }

  /**
   * Writes the text box: a new annotation is created with its text as one
   * "Create <Type> Annotation" undo entry, an existing one changes as one
   * "Modify Annotation". Blank text cancels. Text holding `|` or `=` cannot
   * be stored (`__Annotations` splits on them and Desktop has no escape); the
   * box stays open and says so.
   */
  const commitTextEditor = (): void => {
    const edit = textEdit
    if (edit === undefined) return
    const value = fromLines(edit.el.value)
    if (value.trim() === '') {
      closeTextEditor()
      return
    }
    if (/[|=]/.test(value)) {
      edit.el.setAttribute('aria-invalid', 'true')
      edit.el.title = 'Desktop annotations cannot store | or =.'
      edit.el.style.borderColor = INVALID_COLOR
      return
    }
    closeTextEditor()
    const id = networkId()
    const { target } = edit
    if (target.kind === 'new') {
      createAnnotation(id, {
        type: target.type,
        x: target.x,
        y: target.y,
        width: target.width,
        height: target.height,
        text: value,
      })
    } else {
      setAnnotationText(id, target.uuid, value)
    }
    refresh()
  }

  const openTextEditor = (
    target: TextTarget,
    text: string,
    style: { fontSize: number; fontFamily: string },
  ): void => {
    closeTextEditor()
    const el = document.createElement('textarea')
    el.setAttribute('data-testid', ANNOTATION_TEXT_EDITOR_TESTID)
    el.setAttribute('aria-label', 'Annotation text')
    el.value = text
    el.spellcheck = false
    Object.assign(el.style, {
      position: 'absolute',
      zIndex: '4',
      margin: '0',
      padding: '0 2px',
      boxSizing: 'content-box',
      border: `1px solid ${SELECTION_COLOR}`,
      outline: 'none',
      background: '#fff',
      color: '#000',
      resize: 'none',
      overflow: 'hidden',
      whiteSpace: 'pre',
      lineHeight: '1.2',
      fontFamily: style.fontFamily,
      textAlign: target.type === 'BoundedText' ? 'center' : 'left',
    })
    // Enter commits, Shift+Enter adds a line, Esc cancels. No key leaves the
    // box, so Delete, Ctrl+A and Ctrl+Z stay text edits.
    el.addEventListener('keydown', (event) => {
      event.stopPropagation()
      if (event.isComposing) return
      if (event.key === 'Escape') {
        event.preventDefault()
        closeTextEditor()
      } else if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault()
        commitTextEditor()
      }
    })
    el.addEventListener('input', () => {
      el.removeAttribute('aria-invalid')
      el.title = ''
      el.style.borderColor = SELECTION_COLOR
      placeTextEditor()
    })
    el.addEventListener('blur', () => {
      if (textEdit?.el === el) commitTextEditor()
    })
    // Presses inside the box are text edits, not canvas gestures.
    for (const type of ['mousedown', 'dblclick', 'wheel', 'touchstart']) {
      el.addEventListener(type, (event) => event.stopPropagation())
    }
    container.appendChild(el)
    textEdit = { el, target, fontSize: style.fontSize }
    placeTextEditor()
    el.focus()
    el.select()
  }

  const inTextEditor = (event: Event): boolean =>
    textEdit !== undefined && event.target === textEdit.el

  /** Opens the text box for a new Text or Bounded Text. */
  const editNewText = (target: TextTarget & { kind: 'new' }): void => {
    const style = {
      ...DEFAULT_STYLES[target.type],
      ...useAnnotationStore.getState().lastStyles[target.type],
    }
    openTextEditor(target, DEFAULT_TEXT, {
      fontSize: Number(style['fontSize']) || 14,
      fontFamily: String(style['fontFamily'] ?? 'Arial'),
    })
  }

  /** Opens the text box on an existing Text or Bounded Text. */
  const editExistingText = (a: Annotation): void => {
    const zoom = Number(a.fields['zoom']) || 1
    openTextEditor(
      { kind: 'existing', type: a.type as TextType, uuid: a.uuid },
      toLines(String(a.fields['text'] ?? '')),
      {
        fontSize: (Number(a.fields['fontSize']) || 12) / zoom,
        fontFamily: String(a.fields['fontFamily'] ?? 'Arial'),
      },
    )
  }

  // --- Drag-to-size create -------------------------------------------

  const drawnBox = (start: Point, end: Point): Box => ({
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  })

  const onDrawMove = (event: MouseEvent): void => {
    if (draw === undefined) return
    draw.end = toModel(event)
    drawOverlay()
  }

  const endDraw = (): typeof draw => {
    window.removeEventListener('mousemove', onDrawMove, true)
    window.removeEventListener('mouseup', onDrawUp, true)
    const ended = draw
    draw = undefined
    return ended
  }

  /**
   * Places the Shape or Bounded Text: at the dragged box, or at the default
   * size when the pointer stayed within `CLICK_SLOP` on either axis.
   */
  const onDrawUp = (event: MouseEvent): void => {
    if (draw !== undefined) draw.end = toModel(event)
    const ended = endDraw()
    if (ended === undefined) return
    const box = drawnBox(ended.start, ended.end)
    const zoom = cy.zoom()
    const dragged =
      box.width * zoom >= CLICK_SLOP && box.height * zoom >= CLICK_SLOP
    const placement = dragged
      ? box
      : {
          x: ended.start.x,
          y: ended.start.y,
          width: undefined,
          height: undefined,
        }
    setCreating(undefined)
    if (ended.type === 'Shape') {
      createAnnotation(networkId(), { type: 'Shape', ...placement })
      refresh()
    } else {
      editNewText({ kind: 'new', type: 'BoundedText', ...placement })
    }
    drawOverlay()
  }

  const drawArrowPreview = (): void => {
    const mode = creating()
    if (draw !== undefined) {
      rect(toScreen(drawnBox(draw.start, draw.end)), {
        fill: 'rgba(25,118,210,0.1)',
        stroke: SELECTION_COLOR,
        'data-create-box': draw.type,
      })
    }
    if (mode?.type !== 'Arrow') return
    const candidate =
      hover === undefined ? undefined : layers.boxes().get(hover.toLowerCase())
    if (hover !== undefined && candidate !== undefined) {
      rect(toScreen(candidate), {
        fill: 'rgba(25,118,210,0.15)',
        stroke: SELECTION_COLOR,
        'stroke-width': '2',
        'data-arrow-candidate': hover,
      })
    }
    if (mode.source === undefined) return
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
   * `AnnotationMediator.java:251-268`). A Text opens its text box at the
   * press; a Shape or Bounded Text is placed on release, at the dragged size.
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
      case 'Text':
        setCreating(undefined)
        editNewText({ kind: 'new', type: 'Text', x: p.x, y: p.y })
        return
      case 'Shape':
      case 'BoundedText':
        draw = { type: mode.type, start: p, end: p }
        window.addEventListener('mousemove', onDrawMove, true)
        window.addEventListener('mouseup', onDrawUp, true)
        return
      case 'Image':
        setCreating(undefined)
        onRequestImage(p)
        return
      case 'Arrow': {
        if (mode.source === undefined) {
          // The first click must land on an annotation (Desktop
          // `AddAnnotationTask.java:88-90`); elsewhere the hint says why
          // nothing happened.
          const source = arrowAnchorAt(layers.annotations(), layers.boxes(), p)
          if (source !== undefined) {
            pointer = p
            hover = undefined
            setCreating({ type: 'Arrow', source })
          } else {
            setCreating({ type: 'Arrow', missed: true })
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

  /**
   * While an arrow create is pending, tracks the annotation under the pointer
   * that the arrow can start or end on, and the pointer for the preview line.
   */
  const onPointerMove = (event: MouseEvent): void => {
    const mode = creating()
    if (mode?.type !== 'Arrow') return
    const p = toModel(event)
    const next = arrowAnchorAt(
      layers.annotations(),
      layers.boxes(),
      p,
      mode.source,
    )
    if (mode.source === undefined && next === hover) return
    hover = next
    if (mode.source !== undefined) pointer = p
    drawOverlay()
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || creating() === undefined) return
    event.stopPropagation()
    endDraw()
    setCreating(undefined)
  }

  /** Crosshair while a create is pending, as Desktop. */
  const updateCursor = (): void => {
    container.style.cursor = creating() === undefined ? '' : 'crosshair'
  }

  const drawOverlay = (): void => {
    while (svg.firstChild !== null) svg.removeChild(svg.firstChild)
    placeTextEditor()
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
      if (canRotate(layers.annotations(), selected)) {
        // The rotate handle: a circle on a stem above the top edge.
        const stem = document.createElementNS(SVG_NS, 'line')
        stem.setAttribute('x1', String(points.n.x))
        stem.setAttribute('y1', String(points.n.y))
        stem.setAttribute('x2', String(points.n.x))
        stem.setAttribute('y2', String(points.n.y - ROTATE_HANDLE_OFFSET))
        stem.setAttribute('stroke', SELECTION_COLOR)
        svg.appendChild(stem)
        const knob = document.createElementNS(SVG_NS, 'circle')
        knob.setAttribute('cx', String(points.n.x))
        knob.setAttribute('cy', String(points.n.y - ROTATE_HANDLE_OFFSET))
        knob.setAttribute('r', String(ROTATE_HANDLE_RADIUS))
        knob.setAttribute('fill', '#fff')
        knob.setAttribute('stroke', SELECTION_COLOR)
        knob.setAttribute('data-rotate-handle', 'true')
        svg.appendChild(knob)
      }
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
      const zoom = cy.zoom()
      const clicked =
        band.width * zoom < CLICK_SLOP && band.height * zoom < CLICK_SLOP
          ? hitTest(
              ended.list,
              ended.boxes,
              drag.start,
              elementAt,
              undefined,
              ARROW_HIT_REACH / zoom,
            )
          : undefined
      if (clicked !== undefined) {
        // Shift/Ctrl/⌘ + click on a background annotation toggles it.
        select(
          drag.base.some((u) => sameUuid(u, clicked))
            ? drag.base.filter((u) => !sameUuid(u, clicked))
            : [...drag.base, clicked],
        )
      } else {
        const inside = insideRect(ended.list, ended.boxes, band)
        select([...new Set([...drag.base, ...inside])])
      }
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

  /**
   * A press on an unselected background annotation goes to Cytoscape. When
   * the release follows within `CLICK_SLOP`, it was a click: select the
   * annotation. A longer drag was a pan.
   */
  let behind: { uuid: string; x: number; y: number } | undefined
  const onBehindUp = (event: MouseEvent): void => {
    window.removeEventListener('mouseup', onBehindUp, true)
    const pressed = behind
    behind = undefined
    if (
      pressed !== undefined &&
      Math.abs(event.clientX - pressed.x) < CLICK_SLOP &&
      Math.abs(event.clientY - pressed.y) < CLICK_SLOP
    ) {
      select([pressed.uuid])
    }
  }

  const onMouseDown = (event: MouseEvent): void => {
    if (inTextEditor(event)) return
    // A press outside the open text box commits it, then acts as usual.
    commitTextEditor()
    // A right press released outside the container leaves no `contextmenu`
    // here; each press starts afresh.
    menuPending = false
    swallowMenu = false
    const mode = creating()
    if (mode !== undefined && state === undefined && draw === undefined) {
      onCreatePress(event, mode)
      return
    }
    if (!active() || state !== undefined || draw !== undefined) return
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
      // Off a foreground or selected annotation, the network menu opens.
      const hit = hitTest(
        list,
        boxes,
        p,
        elementAt,
        selected,
        ARROW_HIT_REACH / cy.zoom(),
      )
      menuPending = hit !== undefined
      if (hit === undefined) return
      if (!selected.some((u) => u.toLowerCase() === hit.toLowerCase())) {
        select([hit])
      }
      stop(event)
      return
    }
    if (event.button !== 0) return

    const target = pressTarget(
      list,
      boxes,
      selected,
      p,
      cy.zoom(),
      elementAt,
      true,
    )
    if (target?.kind === 'rotate') {
      stop(event)
      begin({ kind: 'rotate', start: p, union: target.union }, selected)
      return
    }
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
      // The rubber band adds annotations to the selection. The press is not
      // stopped: Cytoscape's own box selection adds the nodes and edges in
      // the same rectangle.
      begin({ kind: 'band', start: p, end: p, base: selected }, selected)
      return
    }
    // A node, an edge or empty canvas: back to node selection. Drop the
    // annotation selection and let Cytoscape take the press.
    if (selected.length > 0) select([])
    const under = hitTest(
      list,
      boxes,
      p,
      elementAt,
      undefined,
      ARROW_HIT_REACH / cy.zoom(),
    )
    if (under !== undefined) {
      behind = { uuid: under, x: event.clientX, y: event.clientY }
      window.addEventListener('mouseup', onBehindUp, true)
    }
  }

  /**
   * Double-click on a Text or Bounded Text edits its text in place; on any
   * other creatable annotation it opens the properties editor (Desktop:
   * Appearance tab). On a group it only selects: the editor has no form for
   * a group, and an open flag left set would pop the editor on the next click.
   */
  const onDoubleClick = (event: MouseEvent): void => {
    if (inTextEditor(event)) return
    if (!active() || creating() !== undefined) return
    const list = layers.annotations()
    const hit = hitTest(
      list,
      layers.boxes(),
      toModel(event),
      elementAt,
      selection(),
      ARROW_HIT_REACH / cy.zoom(),
    )
    if (hit === undefined) return
    stop(event)
    select([hit])
    const annotation = getAnnotation(list, hit)
    if (
      annotation?.type === AnnotationType.Text ||
      annotation?.type === AnnotationType.BoundedText
    ) {
      editExistingText(annotation)
      return
    }
    if (
      annotation === undefined ||
      !(CREATABLE_TYPES as readonly string[]).includes(annotation.type)
    ) {
      return
    }
    useAnnotationStore.getState().setPropertiesOpen(true)
  }

  const onContextMenuEvent = (event: MouseEvent): void => {
    if (inTextEditor(event)) return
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
      if (next.creating?.type !== 'Arrow') hover = undefined
      updateCursor()
    }
    if (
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
      endDraw()
      closeTextEditor()
      window.removeEventListener('mouseup', onBehindUp, true)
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
