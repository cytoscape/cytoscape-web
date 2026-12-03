/**
 * Pointer handling of the annotation editor (Q-17) against a stub Cytoscape
 * core and stub layers: which press selects what.
 */
import { act } from '@testing-library/react'
import type { Core } from 'cytoscape'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAnnotationStore } from '../../../../data/hooks/stores/AnnotationStore'
import { readAnnotations } from '../../../../models/AnnotationModel'
import {
  shape,
  UUID_A,
  UUID_B,
} from '../../../../models/AnnotationModel/impl/testFixtures'
import {
  type AnnotationEditor,
  createAnnotationEditor,
} from './annotationEditor'
import type { AnnotationLayers } from './annotationLayers'
import type { Box } from './annotationPainter'

const NET = 'annotation-editor-net'

const list = readAnnotations([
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
]).annotations

const boxes = new Map<string, Box>([
  [UUID_A.toLowerCase(), { x: 0, y: 0, width: 100, height: 100 }],
  [UUID_B.toLowerCase(), { x: 200, y: 0, width: 100, height: 100 }],
])

describe('annotation editor pointer handling', () => {
  let container: HTMLDivElement
  let editor: AnnotationEditor
  let nodeUnderPointer = false
  const onContextMenu = vi.fn()

  const press = (
    type: 'mousedown' | 'contextmenu',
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
      container.dispatchEvent(event)
    })
    return event
  }
  const release = (x: number, y: number): void => {
    act(() => {
      window.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y }),
      )
    })
  }
  const selected = () => useAnnotationStore.getState().selected[NET] ?? []

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    nodeUnderPointer = false
    onContextMenu.mockReset()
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
      annotations: () => list,
      boxes: () => boxes,
      setAfterPaint: () => undefined,
      redraw: () => undefined,
      bounds: () => undefined,
      paintExport: () => undefined,
      dispose: () => undefined,
    }
    act(() => {
      useAnnotationStore.getState().setEditing(true)
      useAnnotationStore.getState().setSelected(NET, [])
    })
    editor = createAnnotationEditor({
      cy,
      layers,
      networkId: () => NET,
      readOnly: () => false,
      onContextMenu,
      onRequestImage: () => undefined,
    })
  })

  afterEach(() => {
    editor.dispose()
    container.remove()
    act(() => {
      useAnnotationStore.getState().setEditing(false)
    })
  })

  it('a node over a background annotation keeps the press', () => {
    nodeUnderPointer = true
    const event = press('mousedown', 250, 50)
    release(250, 50)
    expect(event.defaultPrevented).toBe(false)
    expect(selected()).toEqual([])
  })

  it('a plain click on one of several selected collapses to it', () => {
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_A, UUID_B])
    })
    press('mousedown', 50, 50)
    release(50, 50)
    expect(selected()).toEqual([UUID_A])
  })

  it('a right press left pending does not open the menu after Annotate ends', () => {
    press('mousedown', 50, 50, { button: 2 })
    act(() => {
      useAnnotationStore.getState().setEditing(false)
    })
    press('mousedown', 50, 50, { button: 2 })
    const event = press('contextmenu', 50, 50, { button: 2 })
    expect(onContextMenu).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })
})
