/**
 * Create mode of the annotation editor against a stub Cytoscape core
 * and stub layers: what each click in create mode writes, and how Esc and a
 * right click cancel.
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

const NET = 'annotation-create-net'

const boxes = new Map<string, Box>([
  [UUID_A.toLowerCase(), { x: 0, y: 0, width: 100, height: 100 }],
  [UUID_B.toLowerCase(), { x: 200, y: 0, width: 100, height: 100 }],
])

/** A node centred at (400, 400), 40 wide. */
const NODE = { x: 400, y: 400, half: 20 }

describe('annotation create mode', () => {
  let container: HTMLDivElement
  let editor: AnnotationEditor
  const onRequestImage = vi.fn()

  const press = (
    x: number,
    y: number,
    init: MouseEventInit = {},
    type: 'mousedown' | 'contextmenu' = 'mousedown',
  ): MouseEvent => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      ...init,
    })
    act(() => {
      container.dispatchEvent(event)
    })
    return event
  }
  const list = () => useAnnotationStore.getState().get(NET)
  const created = () =>
    list().filter((a) => a.uuid !== UUID_A && a.uuid !== UUID_B)
  const creating = () => useAnnotationStore.getState().creating
  const startCreate = (type: any): void => {
    act(() => {
      useAnnotationStore.getState().setCreating({ type })
    })
  }

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    onRequestImage.mockReset()
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useAnnotationStore.getState().remove(NET)
      useAnnotationStore.getState().load(NET, [
        shape({ x: '0', y: '0', width: '100', height: '100', z: '0' }),
        shape({
          uuid: UUID_B,
          name: 'B',
          x: '200',
          y: '0',
          width: '100',
          height: '100',
          z: '1',
        }),
      ])
      useAnnotationStore.setState({
        lastStyles: {},
        creating: undefined,
        selected: {},
        propertiesOpen: false,
      })
    })
    const node = {
      id: () => 'n1',
      isNode: () => true,
      position: () => ({ x: NODE.x, y: NODE.y }),
    }
    const cy = {
      container: () => container,
      pan: () => ({ x: 0, y: 0 }),
      zoom: () => 1,
      renderer: () => ({
        findNearestElement: (x: number, y: number) =>
          Math.abs(x - NODE.x) <= NODE.half && Math.abs(y - NODE.y) <= NODE.half
            ? node
            : null,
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
      paintExport: () => 0,
      dispose: () => undefined,
    }
    editor = createAnnotationEditor({
      cy,
      layers,
      networkId: () => NET,
      readOnly: () => false,
      onContextMenu: vi.fn(),
      onRequestImage,
    })
  })

  afterEach(() => {
    editor.dispose()
    container.remove()
    act(() => {
      useAnnotationStore.getState().setCreating(undefined)
    })
  })

  /** Releases the button where it was pressed: a click, not a drag. */
  const release = (x: number, y: number): void => {
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y }),
      )
    })
  }
  /** Commits the open inline text box with Enter. */
  const commitText = (): void => {
    const box = container.querySelector(
      '[data-testid="annotation-text-editor"]',
    )
    act(() => {
      box?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
    })
  }

  it('a click places a Shape by its top-left corner and ends create mode', () => {
    startCreate('Shape')
    expect(container.style.cursor).toBe('crosshair')
    const event = press(500, 600)
    expect(event.defaultPrevented).toBe(true)
    release(500, 600)
    expect(created()).toHaveLength(1)
    expect(created()[0]).toMatchObject({ type: 'Shape' })
    expect(created()[0].fields).toMatchObject({ x: 500, y: 600 })
    expect(creating()).toBeUndefined()
    expect(container.style.cursor).toBe('')
    const state = useAnnotationStore.getState()
    expect(state.selected[NET]).toEqual([created()[0].uuid])
    expect(state.propertiesOpen).toBe(true)
  })

  it('creates Text and Bounded Text at the click, with the default text when none is typed', () => {
    startCreate('Text')
    press(10, 20)
    commitText()
    startCreate('BoundedText')
    press(30, 40)
    release(30, 40)
    commitText()
    expect(created().map((a) => a.type)).toEqual(['Text', 'BoundedText'])
    expect(created().map((a) => a.fields['text'])).toEqual(['Text', 'Text'])
  })

  it('Esc cancels a pending create; the next click creates nothing', () => {
    startCreate('Shape')
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(creating()).toBeUndefined()
    const event = press(500, 600)
    expect(event.defaultPrevented).toBe(false)
    expect(created()).toEqual([])
  })

  it('a right click cancels and swallows its context menu', () => {
    startCreate('Text')
    press(500, 600, { button: 2 })
    const menu = press(500, 600, { button: 2 }, 'contextmenu')
    expect(menu.defaultPrevented).toBe(true)
    expect(creating()).toBeUndefined()
    expect(created()).toEqual([])
  })

  it('an Image click asks for the URL at the click point', () => {
    startCreate('Image')
    press(70, 80)
    expect(onRequestImage).toHaveBeenCalledWith({ x: 70, y: 80 })
    expect(creating()).toBeUndefined()
    expect(created()).toEqual([])
  })

  describe('arrow', () => {
    it('creates nothing for a first click off any annotation', () => {
      startCreate('Arrow')
      press(500, 600)
      expect(creating()).toEqual({ type: 'Arrow', missed: true })
      expect(created()).toEqual([])
    })

    it('two clicks join two annotations', () => {
      startCreate('Arrow')
      press(50, 50)
      expect(creating()).toEqual({ type: 'Arrow', source: UUID_A })
      press(250, 50)
      expect(created()).toHaveLength(1)
      expect(created()[0].fields).toMatchObject({
        sourceAnnotation: UUID_A,
        targetAnnotation: UUID_B,
        x: 50,
        y: 50,
      })
      expect(creating()).toBeUndefined()
    })

    it('snaps the target to a node centre', () => {
      startCreate('Arrow')
      press(50, 50)
      press(410, 390)
      expect(created()[0].fields['targetNode']).toBe('400,400')
      expect(
        useAnnotationStore.getState().arrowNodes[NET]?.[
          created()[0].uuid.toLowerCase()
        ],
      ).toBe('n1')
    })

    it('ends on a free point', () => {
      startCreate('Arrow')
      press(50, 50)
      press(600, 700)
      expect(created()[0].fields['targetPoint']).toBe('600,700')
    })

    it('Esc removes the half-built arrow', () => {
      startCreate('Arrow')
      press(50, 50)
      act(() => {
        container.dispatchEvent(
          new MouseEvent('mousemove', {
            bubbles: true,
            clientX: 90,
            clientY: 90,
          }),
        )
      })
      expect(container.querySelector('[data-arrow-preview]')).not.toBeNull()
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      })
      expect(creating()).toBeUndefined()
      expect(container.querySelector('[data-arrow-preview]')).toBeNull()
      expect(created()).toEqual([])
    })

    it('starts from a source the context menu chose', () => {
      act(() => {
        useAnnotationStore
          .getState()
          .setCreating({ type: 'Arrow', source: UUID_B })
      })
      press(50, 50)
      expect(created()[0].fields).toMatchObject({
        sourceAnnotation: UUID_B,
        targetAnnotation: UUID_A,
      })
    })
  })

  it('double-click on a shape opens the properties editor', () => {
    const event = new MouseEvent('dblclick', {
      bubbles: true,
      cancelable: true,
      clientX: 250,
      clientY: 50,
    })
    act(() => {
      container.dispatchEvent(event)
    })
    const state = useAnnotationStore.getState()
    expect(state.selected[NET]).toEqual([UUID_B])
    expect(state.propertiesOpen).toBe(true)
  })

  it('double-click on a group member selects the group and leaves the properties editor closed', () => {
    act(() => {
      useAnnotationStore.getState().remove(NET)
      useAnnotationStore.getState().load(NET, [
        shape({
          x: '0',
          y: '0',
          width: '100',
          height: '100',
          z: '0',
          parent: UUID_C,
        }),
        pipe({
          type: `${CLASS}.GroupAnnotation`,
          uuid: UUID_C,
          canvas: 'foreground',
          name: 'G',
          x: '0',
          y: '0',
          z: '1',
          memberUUIDs: UUID_A,
        }),
      ])
    })
    const event = new MouseEvent('dblclick', {
      bubbles: true,
      cancelable: true,
      clientX: 50,
      clientY: 50,
    })
    act(() => {
      container.dispatchEvent(event)
    })
    const state = useAnnotationStore.getState()
    expect(state.selected[NET]).toEqual([UUID_C])
    expect(state.propertiesOpen).toBe(false)
  })
})
