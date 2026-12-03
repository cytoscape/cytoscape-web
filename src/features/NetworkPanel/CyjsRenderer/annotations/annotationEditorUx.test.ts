/**
 * Q-19 edit and create flows of the annotation editor, against a stub
 * Cytoscape core and stub layers: selection with no Annotate toggle, the
 * inline text box, drag-to-size creates, the rotate handle, and the arrow
 * create feedback.
 */
import { act } from '@testing-library/react'
import type { Core } from 'cytoscape'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAnnotationStore } from '../../../../data/hooks/stores/AnnotationStore'
import { useUndoStore } from '../../../../data/hooks/stores/UndoStore'
import {
  CLASS,
  pipe,
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from '../../../../models/AnnotationModel/impl/testFixtures'
import {
  type AnnotationEditor,
  createAnnotationEditor,
} from './annotationEditor'
import type { AnnotationLayers } from './annotationLayers'
import type { Box } from './annotationPainter'

vi.mock('../../../../data/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../data/db')>()
  const mocked: Record<string, any> = { ...actual }
  for (const key of Object.keys(actual)) {
    if (
      key.startsWith('put') ||
      key.startsWith('delete') ||
      key.startsWith('clear')
    ) {
      mocked[key] = vi.fn().mockResolvedValue(undefined)
    }
  }
  return mocked
})

const NET = 'annotation-ux-net'
const TEXT_EDITOR = '[data-testid="annotation-text-editor"]'

/** A: foreground shape. B: background shape. C: foreground text. */
const boxes = new Map<string, Box>([
  [UUID_A.toLowerCase(), { x: 0, y: 0, width: 100, height: 100 }],
  [UUID_B.toLowerCase(), { x: 200, y: 0, width: 100, height: 100 }],
  [UUID_C.toLowerCase(), { x: 0, y: 200, width: 40, height: 16 }],
])

describe('annotation editor without an Annotate toggle', () => {
  let container: HTMLDivElement
  let editor: AnnotationEditor
  let nodeUnderPointer = false

  const mouse = (
    target: EventTarget,
    type: string,
    x: number,
    y: number,
    init: MouseEventInit = {},
  ): MouseEvent => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      ...init,
    })
    act(() => {
      target.dispatchEvent(event)
    })
    return event
  }
  const press = (x: number, y: number, init: MouseEventInit = {}) =>
    mouse(container, 'mousedown', x, y, init)
  const move = (x: number, y: number) => mouse(window, 'mousemove', x, y)
  const release = (x: number, y: number) => mouse(window, 'mouseup', x, y)
  const click = (x: number, y: number, init: MouseEventInit = {}) => {
    const event = press(x, y, init)
    release(x, y)
    return event
  }
  const key = (target: EventTarget, init: KeyboardEventInit): void => {
    act(() => {
      target.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          ...init,
        }),
      )
    })
  }
  const list = () => useAnnotationStore.getState().get(NET)
  const created = () =>
    list().filter((a) => ![UUID_A, UUID_B, UUID_C].includes(a.uuid))
  const selected = () => useAnnotationStore.getState().selected[NET] ?? []
  const creating = () => useAnnotationStore.getState().creating
  const undoStack = () =>
    useUndoStore.getState().undoRedoStacks[NET]?.undoStack ?? []
  const startCreate = (type: any): void => {
    act(() => {
      useAnnotationStore.getState().setCreating({ type })
    })
  }
  const textEditor = () =>
    container.querySelector<HTMLTextAreaElement>(TEXT_EDITOR)
  const type = (value: string): HTMLTextAreaElement => {
    const box = textEditor()
    if (box === null) throw new Error('no inline text box')
    box.value = value
    return box
  }

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    nodeUnderPointer = false
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useAnnotationStore.getState().remove(NET)
      useAnnotationStore.getState().load(NET, [
        shape({ x: '0', y: '0', width: '100', height: '100', z: '0' }),
        shape({
          uuid: UUID_B,
          name: 'B',
          canvas: 'background',
          x: '200',
          y: '0',
          width: '100',
          height: '100',
          z: '0',
        }),
        pipe({
          type: `${CLASS}.TextAnnotation`,
          uuid: UUID_C,
          canvas: 'foreground',
          name: 'hi',
          x: '0',
          y: '200',
          z: '1',
          text: 'hi',
          fontSize: '12',
        }),
      ])
      useAnnotationStore.setState({
        lastStyles: {},
        creating: undefined,
        selected: {},
        propertiesOpen: false,
      })
    })
    const cy = {
      container: () => container,
      pan: () => ({ x: 0, y: 0 }),
      zoom: () => 1,
      renderer: () => ({
        findNearestElement: () => (nodeUnderPointer ? {} : null),
      }),
    } as unknown as Core
    const layers: AnnotationLayers = {
      attach: () => undefined,
      setAnnotations: () => undefined,
      setBackgroundColor: () => undefined,
      annotations: () => list(),
      boxes: () => boxes,
      setAfterPaint: () => undefined,
      redraw: () => undefined,
      bounds: () => undefined,
      paintExport: () => undefined,
      dispose: () => undefined,
    }
    editor = createAnnotationEditor({
      cy,
      layers,
      networkId: () => NET,
      readOnly: () => false,
      onContextMenu: vi.fn(),
      onRequestImage: vi.fn(),
    })
  })

  afterEach(() => {
    editor.dispose()
    container.remove()
    act(() => {
      useAnnotationStore.getState().setCreating(undefined)
    })
  })

  describe('selection', () => {
    it('a click on a foreground annotation selects it with no mode to turn on', () => {
      const event = click(50, 50)
      expect(event.defaultPrevented).toBe(true)
      expect(selected()).toEqual([UUID_A])
      expect(
        container
          .querySelector('[data-testid="annotation-edit-overlay"]')
          ?.getAttribute('data-selected'),
      ).toBe(UUID_A)
    })

    it('a foreground annotation over a node still takes the click', () => {
      nodeUnderPointer = true
      click(50, 50)
      expect(selected()).toEqual([UUID_A])
    })

    it('a click on empty canvas clears the annotation selection and passes through', () => {
      click(50, 50)
      const event = click(500, 500)
      expect(event.defaultPrevented).toBe(false)
      expect(selected()).toEqual([])
    })

    it('a click on a node clears the annotation selection and passes through', () => {
      click(50, 50)
      nodeUnderPointer = true
      const event = click(500, 500)
      expect(event.defaultPrevented).toBe(false)
      expect(selected()).toEqual([])
    })

    it('a click on a background annotation selects it; the press still reaches Cytoscape', () => {
      const event = click(250, 50)
      expect(event.defaultPrevented).toBe(false)
      expect(selected()).toEqual([UUID_B])
    })

    it('a drag that starts on a background annotation pans and selects nothing', () => {
      const event = press(250, 50)
      move(280, 90)
      release(280, 90)
      expect(event.defaultPrevented).toBe(false)
      expect(selected()).toEqual([])
      expect(list().find((a) => a.uuid === UUID_B)?.fields['x']).toBe(200)
    })

    it('a selected background annotation moves by a drag', () => {
      click(250, 50)
      const event = press(250, 50)
      move(260, 70)
      release(260, 70)
      expect(event.defaultPrevented).toBe(true)
      expect(list().find((a) => a.uuid === UUID_B)?.fields).toMatchObject({
        x: 210,
        y: 20,
      })
    })
  })

  describe('inline text box', () => {
    it('a placed Text takes typing at once and Enter creates it as one undo entry', () => {
      startCreate('Text')
      press(500, 600)
      const box = textEditor()
      expect(box).not.toBeNull()
      expect(document.activeElement).toBe(box)
      expect(created()).toEqual([])
      expect(creating()).toBeUndefined()
      key(type('Hello'), { key: 'Enter' })
      expect(textEditor()).toBeNull()
      expect(created()).toHaveLength(1)
      expect(created()[0]).toMatchObject({ type: 'Text' })
      expect(created()[0].fields).toMatchObject({
        x: 500,
        y: 600,
        text: 'Hello',
        name: 'Hello',
      })
      expect(undoStack().map((e) => e.description)).toEqual([
        'Create Text Annotation',
      ])
      expect(selected()).toEqual([created()[0].uuid])
    })

    it('Esc cancels a placed Text: nothing is created', () => {
      startCreate('Text')
      press(500, 600)
      key(type('Hello'), { key: 'Escape' })
      expect(textEditor()).toBeNull()
      expect(created()).toEqual([])
      expect(undoStack()).toEqual([])
    })

    it('Shift+Enter adds a line to a Bounded Text; Enter commits both lines', () => {
      startCreate('BoundedText')
      click(500, 600)
      const box = type('one\ntwo')
      key(box, { key: 'Enter', shiftKey: true })
      expect(textEditor()).toBe(box)
      expect(created()).toEqual([])
      key(box, { key: 'Enter' })
      expect(created()).toHaveLength(1)
      expect(created()[0]).toMatchObject({ type: 'BoundedText' })
      expect(created()[0].fields).toMatchObject({
        text: 'one\\ntwo',
        width: 100,
        height: 40,
      })
      expect(undoStack()).toHaveLength(1)
    })

    it('a press outside the box commits it', () => {
      startCreate('Text')
      press(500, 600)
      type('Note')
      press(800, 800)
      expect(textEditor()).toBeNull()
      expect(created().map((a) => a.fields['text'])).toEqual(['Note'])
    })

    it('a press inside the box is left to the box', () => {
      startCreate('Text')
      press(500, 600)
      const box = type('Note')
      const event = mouse(box, 'mousedown', 505, 605)
      expect(event.defaultPrevented).toBe(false)
      expect(textEditor()).toBe(box)
      expect(created()).toEqual([])
    })

    it('double-click on a text annotation edits its text in place, one undo entry', () => {
      mouse(container, 'dblclick', 10, 205)
      const box = textEditor()
      expect(box?.value).toBe('hi')
      expect(document.activeElement).toBe(box)
      expect(useAnnotationStore.getState().propertiesOpen).toBe(false)
      key(type('hello there'), { key: 'Enter' })
      expect(textEditor()).toBeNull()
      expect(list().find((a) => a.uuid === UUID_C)?.fields).toMatchObject({
        text: 'hello there',
        name: 'hello there',
      })
      expect(undoStack().map((e) => e.description)).toEqual([
        'Modify Annotation',
      ])
    })

    it('Esc leaves an edited text annotation as it was', () => {
      mouse(container, 'dblclick', 10, 205)
      key(type('changed'), { key: 'Escape' })
      expect(textEditor()).toBeNull()
      expect(list().find((a) => a.uuid === UUID_C)?.fields['text']).toBe('hi')
      expect(undoStack()).toEqual([])
    })

    it('double-click on a shape opens the properties editor', () => {
      mouse(container, 'dblclick', 50, 50)
      expect(textEditor()).toBeNull()
      expect(selected()).toEqual([UUID_A])
      expect(useAnnotationStore.getState().propertiesOpen).toBe(true)
    })

    it('a click on empty canvas closes the properties editor; the next click only selects', () => {
      mouse(container, 'dblclick', 50, 50)
      click(500, 500)
      expect(useAnnotationStore.getState().propertiesOpen).toBe(false)
      click(50, 50)
      expect(selected()).toEqual([UUID_A])
      expect(useAnnotationStore.getState().propertiesOpen).toBe(false)
    })
  })

  describe('drag to size', () => {
    it('a click-drag draws a Shape at the dragged size', () => {
      startCreate('Shape')
      press(500, 600)
      move(620, 680)
      expect(container.querySelector('[data-create-box]')).not.toBeNull()
      release(620, 680)
      expect(created()).toHaveLength(1)
      expect(created()[0].fields).toMatchObject({
        x: 500,
        y: 600,
        width: 120,
        height: 80,
      })
      expect(creating()).toBeUndefined()
      expect(container.querySelector('[data-create-box]')).toBeNull()
      expect(undoStack()).toHaveLength(1)
    })

    it('a drag up and to the left draws the same box', () => {
      startCreate('Shape')
      press(620, 680)
      move(500, 600)
      release(500, 600)
      expect(created()[0].fields).toMatchObject({
        x: 500,
        y: 600,
        width: 120,
        height: 80,
      })
    })

    it('a plain click keeps the default Shape size', () => {
      startCreate('Shape')
      click(500, 600)
      expect(created()[0].fields).toMatchObject({
        x: 500,
        y: 600,
        width: 100,
        height: 100,
      })
    })

    it('a click-drag sizes a Bounded Text, then its text box opens', () => {
      startCreate('BoundedText')
      press(500, 600)
      move(700, 660)
      release(700, 660)
      expect(created()).toEqual([])
      key(type('Label'), { key: 'Enter' })
      expect(created()[0].fields).toMatchObject({
        x: 500,
        y: 600,
        width: 200,
        height: 60,
        text: 'Label',
      })
      expect(undoStack()).toHaveLength(1)
    })

    it('Esc during the drag cancels the create', () => {
      startCreate('Shape')
      press(500, 600)
      move(620, 680)
      key(window, { key: 'Escape' })
      release(620, 680)
      expect(created()).toEqual([])
      expect(creating()).toBeUndefined()
    })
  })

  describe('rotate handle', () => {
    const rotation = () =>
      list().find((a) => a.uuid === UUID_A)?.fields['rotation']

    it('shows above a single selection and rotates it by a drag', () => {
      click(50, 50)
      const handle = container.querySelector('[data-rotate-handle]')
      expect(handle).not.toBeNull()
      // The handle sits 24 px above the top edge's midpoint; the centre is
      // (50, 50), so a drag to its right is a quarter turn clockwise.
      const event = press(50, -24)
      expect(event.defaultPrevented).toBe(true)
      move(150, 50)
      release(150, 50)
      expect(rotation()).toBe(90)
      expect(undoStack().map((e) => e.description)).toEqual([
        'Rotate Annotation',
      ])
    })

    it('is not drawn for several selected', () => {
      act(() => {
        useAnnotationStore.getState().setSelected(NET, [UUID_A, UUID_C])
      })
      expect(container.querySelector('[data-rotate-handle]')).toBeNull()
    })

    it('Ctrl + drag on a resize handle still rotates', () => {
      click(50, 50)
      // The `n` handle is at (50, 0), straight above the centre.
      press(50, 0, { ctrlKey: true })
      move(150, 50)
      release(150, 50)
      expect(rotation()).toBe(90)
    })
  })

  describe('arrow create feedback', () => {
    const hover = (x: number, y: number) => mouse(container, 'mousemove', x, y)
    const candidate = () =>
      container
        .querySelector('[data-arrow-candidate]')
        ?.getAttribute('data-arrow-candidate')

    it('highlights a valid start annotation under the pointer', () => {
      startCreate('Arrow')
      hover(50, 50)
      expect(candidate()).toBe(UUID_A)
      hover(500, 500)
      expect(candidate()).toBeUndefined()
    })

    it('highlights nothing outside an arrow create', () => {
      hover(50, 50)
      expect(candidate()).toBeUndefined()
    })

    it('a first click off every annotation is reported, and the create stays pending', () => {
      startCreate('Arrow')
      press(500, 600)
      expect(creating()).toEqual({ type: 'Arrow', missed: true })
      expect(created()).toEqual([])
      press(50, 50)
      expect(creating()).toEqual({ type: 'Arrow', source: UUID_A })
    })
  })
})
