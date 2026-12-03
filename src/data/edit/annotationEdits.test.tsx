/**
 * Canvas edits of annotations (Q-17): each is ONE undo entry that snapshots
 * the whole `__Annotations` list before and after, labelled as Desktop labels
 * it (annotation design decision 8).
 */
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  CLASS,
  pipe,
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from '../../models/AnnotationModel/impl/testFixtures'
import { createNetworkSummary } from '../../models/NetworkSummaryModel/impl/networkSummaryImpl'
import { UndoCommandType } from '../../models/StoreModel/UndoStoreModel'
import { ValueTypeName } from '../../models/TableModel/ValueTypeName'
import { useAnnotationStore } from '../hooks/stores/AnnotationStore'
import { useNetworkSummaryStore } from '../hooks/stores/NetworkSummaryStore'
import { useUiStateStore } from '../hooks/stores/UiStateStore'
import { useUndoStore } from '../hooks/stores/UndoStore'
import { useWorkspaceStore } from '../hooks/stores/WorkspaceStore'
import { useUndoStack } from '../hooks/useUndoStack'
import {
  AnnotationEditLabel,
  applyAnnotationUpdates,
  createAnnotation,
  deleteSelectedAnnotations,
  modifyAnnotation,
  moveSelectedToCanvas,
  reorderSelectedAnnotations,
} from './annotationEdits'

vi.mock('../db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db')>()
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

const NET = 'annotation-edit-net'

const second = shape({ uuid: UUID_B, name: 'B', x: '0.0', y: '0.0', z: '1' })
const group = pipe({
  type: `${CLASS}.GroupAnnotation`,
  uuid: UUID_C,
  canvas: 'foreground',
  name: 'Group 1',
  x: '0.0',
  y: '0.0',
  z: '2',
  memberUUIDs: `${UUID_A},${UUID_B}`,
})

const seed = (
  strings: string[],
  dataType: ValueTypeName = ValueTypeName.ListString,
): void => {
  act(() => {
    useNetworkSummaryStore.getState().add(
      NET,
      createNetworkSummary({
        networkId: NET,
        name: 'n',
        nodeCount: 0,
        edgeCount: 0,
        properties: [
          {
            predicateString: '__Annotations',
            value: strings,
            dataType,
            subNetworkId: null,
          },
        ],
      }),
    )
  })
}

const summaryValue = (): unknown =>
  useNetworkSummaryStore
    .getState()
    .summaries[
      NET
    ].properties.find((p) => p.predicateString === '__Annotations')?.value

const stack = () => useUndoStore.getState().undoRedoStacks[NET]
const list = () => useAnnotationStore.getState().get(NET)

describe('annotation canvas edits', () => {
  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useNetworkSummaryStore.getState().deleteAll()
      useAnnotationStore.getState().remove(NET)
      useAnnotationStore.getState().setSelected(NET, [])
      useWorkspaceStore.getState().deleteAllNetworkModifiedStatuses()
      useWorkspaceStore.getState().setCurrentNetworkId(NET)
      useUiStateStore.getState().setActiveNetworkView('')
    })
  })

  it('a move is one undo entry; undo and redo restore each list', () => {
    seed([shape(), second])
    const before = summaryValue()
    act(() => {
      applyAnnotationUpdates(NET, AnnotationEditLabel.Move, [
        { uuid: UUID_A, patch: { fields: { x: 310, y: 660.5 } } },
        { uuid: UUID_B, patch: { fields: { x: 10, y: 10 } } },
      ])
    })
    const after = summaryValue()
    expect(after).not.toEqual(before)
    expect(stack().undoStack).toHaveLength(1)
    expect(stack().undoStack[0]).toMatchObject({
      undoCommand: UndoCommandType.SET_ANNOTATIONS,
      description: 'Move Annotation(s)',
    })

    const { result } = renderHook(() => useUndoStack())
    act(() => {
      result.current.undoLastEdit()
    })
    expect(summaryValue()).toEqual(before)
    expect(list()[0].fields['x']).toBe(300)

    act(() => {
      result.current.redoLastEdit()
    })
    expect(summaryValue()).toEqual(after)
    expect(list()[0].fields['x']).toBe(310)
  })

  it('records nothing when an edit changes nothing', () => {
    seed([shape()])
    act(() => {
      applyAnnotationUpdates(NET, AnnotationEditLabel.Move, [])
      applyAnnotationUpdates(NET, AnnotationEditLabel.Move, [
        { uuid: UUID_A, patch: { fields: { x: 300 } } },
      ])
    })
    expect(stack()?.undoStack ?? []).toHaveLength(0)
  })

  it('Delete removes the selection, with a group its members, as one entry', () => {
    seed([shape(), second, group])
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_C])
    })
    let deleted = false
    act(() => {
      deleted = deleteSelectedAnnotations(NET)
    })
    expect(deleted).toBe(true)
    expect(list()).toHaveLength(0)
    expect(useAnnotationStore.getState().selected[NET] ?? []).toEqual([])
    expect(stack().undoStack).toHaveLength(1)
    expect(stack().undoStack[0].description).toBe('Remove Annotation(s)')
  })

  it('Delete with no annotation selected does nothing', () => {
    seed([shape()])
    let deleted = true
    act(() => {
      deleted = deleteSelectedAnnotations(NET)
    })
    expect(deleted).toBe(false)
    expect(list()).toHaveLength(1)
  })

  it('bring to front and send to back are one Reorder entry each', () => {
    seed([shape(), second])
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_B])
      reorderSelectedAnnotations(NET, 'front')
    })
    expect(list()[1].fields['z']).toBe(0)
    act(() => {
      reorderSelectedAnnotations(NET, 'back')
    })
    expect(list()[1].fields['z']).toBe(1)
    expect(stack().undoStack.map((e) => e.description)).toEqual([
      'Reorder Annotations',
      'Reorder Annotations',
    ])
  })

  it('pushes the selection to the background layer as one entry', () => {
    seed([shape(), second])
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_A, UUID_B])
      moveSelectedToCanvas(NET, 'background')
    })
    expect(list().map((a) => a.canvas)).toEqual(['background', 'background'])
    expect(stack().undoStack).toHaveLength(1)
  })

  const UUID_D = 'd0000000-0000-4000-8000-00000000000d'
  /** z of each uuid; a lower z paints in front. */
  const zs = (): Record<string, unknown> =>
    Object.fromEntries(list().map((a) => [a.uuid, a.fields['z']]))

  it('a layer move keeps the selection in its paint order', () => {
    // A (z=0) paints in front of B (z=1); list order puts A first.
    seed([shape({ z: '0' }), second])
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_A, UUID_B])
      moveSelectedToCanvas(NET, 'background')
    })
    const z = zs()
    expect(Number(z[UUID_A])).toBeLessThan(Number(z[UUID_B]))
  })

  it('forward and backward at the canvas edge keep relative order', () => {
    // Back to front: A (z=2), B (z=1), D (z=0).
    seed([
      shape({ z: '2' }),
      shape({ uuid: UUID_B, name: 'B', z: '1' }),
      shape({ uuid: UUID_D, name: 'D', z: '0' }),
    ])
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_B, UUID_D])
      reorderSelectedAnnotations(NET, 'forward')
    })
    expect(zs()).toEqual({ [UUID_A]: 2, [UUID_B]: 1, [UUID_D]: 0 })
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_A, UUID_B])
      reorderSelectedAnnotations(NET, 'backward')
    })
    expect(zs()).toEqual({ [UUID_A]: 2, [UUID_B]: 1, [UUID_D]: 0 })
  })

  it('bring to front on a selected group reorders its members', () => {
    // Back to front: group (z=3), A (z=2), B (z=1), D (z=0); D covers A, B.
    seed([
      shape({ z: '2', parent: UUID_C }),
      shape({ uuid: UUID_B, name: 'B', z: '1', parent: UUID_C }),
      shape({ uuid: UUID_D, name: 'D', z: '0' }),
      pipe({
        type: `${CLASS}.GroupAnnotation`,
        uuid: UUID_C,
        canvas: 'foreground',
        name: 'G',
        x: '0',
        y: '0',
        z: '3',
        memberUUIDs: `${UUID_A},${UUID_B}`,
      }),
    ])
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_C])
      reorderSelectedAnnotations(NET, 'front')
    })
    const z = zs()
    expect(Number(z[UUID_B])).toBeLessThan(Number(z[UUID_A]))
    expect(Number(z[UUID_A])).toBeLessThan(Number(z[UUID_D]))
  })

  it('a rejected Delete keeps the selection and still takes the key', () => {
    seed([shape()], ValueTypeName.String)
    expect(list()).toHaveLength(1)
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_A])
    })
    let handled = false
    act(() => {
      handled = deleteSelectedAnnotations(NET)
    })
    expect(handled).toBe(true)
    expect(useAnnotationStore.getState().selected[NET]).toEqual([UUID_A])
  })
})

describe('annotation create (Q-18)', () => {
  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useNetworkSummaryStore.getState().deleteAll()
      useAnnotationStore.getState().remove(NET)
      useAnnotationStore.getState().setEditing(false)
      useAnnotationStore.setState({ lastStyles: {}, creating: undefined })
      useWorkspaceStore.getState().deleteAllNetworkModifiedStatuses()
      useWorkspaceStore.getState().setCurrentNetworkId(NET)
      useUiStateStore.getState().setActiveNetworkView('')
    })
  })

  it('a create is one undo entry with Desktop label, selected, with the editor open', () => {
    seed([shape()])
    const before = summaryValue()
    let uuid: string | undefined
    act(() => {
      uuid = createAnnotation(NET, { type: 'BoundedText', x: 5, y: 6 })
    })
    expect(uuid).toBeDefined()
    expect(list()).toHaveLength(2)
    expect(stack().undoStack).toHaveLength(1)
    expect(stack().undoStack[0]).toMatchObject({
      undoCommand: UndoCommandType.SET_ANNOTATIONS,
      description: 'Create Bounded Text Annotation',
    })
    const state = useAnnotationStore.getState()
    expect(state.editing).toBe(true)
    expect(state.selected[NET]).toEqual([uuid])
    expect(state.propertiesOpen).toBe(true)

    const { result } = renderHook(() => useUndoStack())
    act(() => {
      result.current.undoLastEdit()
    })
    expect(summaryValue()).toEqual(before)
  })

  it('a network with no annotations gets a declared __Annotations list', () => {
    seed([])
    act(() => {
      createAnnotation(NET, { type: 'Shape', x: 0, y: 0 })
    })
    const property = useNetworkSummaryStore
      .getState()
      .summaries[
        NET
      ].properties.find((p) => p.predicateString === '__Annotations')
    expect(property?.dataType).toBe(ValueTypeName.ListString)
    expect(property?.value).toHaveLength(1)
  })

  it('a new annotation inherits the style its type was last edited with', () => {
    seed([])
    let first: string | undefined
    act(() => {
      first = createAnnotation(NET, { type: 'Shape', x: 0, y: 0 })
    })
    act(() => {
      modifyAnnotation(NET, first as string, {
        shapeType: 'ELLIPSE',
        fillColor: -65536,
      })
    })
    expect(stack().undoStack.at(-1)?.description).toBe('Modify Annotation')
    let second: string | undefined
    act(() => {
      second = createAnnotation(NET, { type: 'Shape', x: 200, y: 0 })
    })
    const created = list().find((a) => a.uuid === second)
    expect(created?.fields).toMatchObject({
      shapeType: 'ELLIPSE',
      fillColor: -65536,
      x: 200,
    })
    // Another type keeps its own defaults.
    let text: string | undefined
    act(() => {
      text = createAnnotation(NET, { type: 'Text', x: 0, y: 0 })
    })
    expect(list().find((a) => a.uuid === text)?.fields['fillColor']).toBe(
      undefined,
    )
  })

  it('removing the fill deletes the field', () => {
    seed([])
    let uuid: string | undefined
    act(() => {
      uuid = createAnnotation(NET, {
        type: 'Shape',
        x: 0,
        y: 0,
        style: { fillColor: -65536 },
      })
    })
    act(() => {
      modifyAnnotation(NET, uuid as string, { fillColor: undefined })
    })
    expect(list()[0].fields['fillColor']).toBeUndefined()
  })
})
