/**
 * Canvas edits of annotations: each is ONE undo entry holding the patches
 * between the `__Annotations` list before and after, labelled as Desktop
 * labels it.
 */
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  arrow,
  CLASS,
  pipe,
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from '../../models/AnnotationModel/impl/testFixtures'
import type { Cx2 } from '../../models/CxModel/Cx2'
import { getNetworkProperties } from '../../models/CxModel/impl/networkProperties'
import { createNetworkSummary } from '../../models/NetworkSummaryModel/impl/networkSummaryImpl'
import { UndoCommandType } from '../../models/StoreModel/UndoStoreModel'
import { ValueTypeName } from '../../models/TableModel/ValueTypeName'
import type { NetworkView } from '../../models/ViewModel'
import { useAnnotationStore } from '../hooks/stores/AnnotationStore'
import { useMessageStore } from '../hooks/stores/MessageStore'
import { useNetworkSummaryStore } from '../hooks/stores/NetworkSummaryStore'
import { useUiStateStore } from '../hooks/stores/UiStateStore'
import { useUndoStore } from '../hooks/stores/UndoStore'
import { useViewModelStore } from '../hooks/stores/ViewModelStore'
import { useWorkspaceStore } from '../hooks/stores/WorkspaceStore'
import { useUndoStack } from '../hooks/useUndoStack'
import {
  AnnotationEditLabel,
  applyAnnotationUpdates,
  canPasteAnnotationStyle,
  copySelectedAnnotations,
  copySelectedAnnotationStyle,
  createAnnotation,
  cutSelectedAnnotations,
  deleteSelectedAnnotations,
  duplicateSelectedAnnotations,
  groupSelectedAnnotations,
  modifyAnnotation,
  modifyAnnotations,
  moveSelectedToCanvas,
  nudgeAnnotations,
  pasteAnnotations,
  pasteAnnotationStyle,
  renameAnnotation,
  reorderSelectedAnnotations,
  ungroupSelectedAnnotations,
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

/** An arrow from A to the node n2, centred at 100,100 */
const nodeArrow = arrow({ targetPoint: undefined, targetNode: '100,100' })

/** A view of NET holding n2, with `nodeArrow` bound to it. */
const seedNodeView = (): void => {
  const view: NetworkView = {
    id: NET,
    type: 'nodeLink',
    viewId: `${NET}-nodeLink-1`,
    nodeViews: {
      n2: {
        id: 'n2',
        x: 100,
        y: 100,
        values: new Map([
          ['nodeWidth', 35],
          ['nodeHeight', 35],
        ]),
      },
    },
    edgeViews: {},
    selectedNodes: [],
    selectedEdges: [],
    values: new Map(),
  }
  act(() => {
    useViewModelStore.getState().add(NET, view)
    useAnnotationStore.getState().setArrowNode(NET, UUID_B, 'n2')
  })
}

const stack = () => useUndoStore.getState().undoRedoStacks[NET]
const list = () => useAnnotationStore.getState().get(NET)

describe('annotation canvas edits', () => {
  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useNetworkSummaryStore.getState().deleteAll()
      useViewModelStore.getState().deleteAll()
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

  const nudgeA = (x: number): boolean =>
    nudgeAnnotations(NET, [{ uuid: UUID_A, patch: { fields: { x } } }])

  it('a burst of nudges is one undo entry; undo returns to its start', () => {
    seed([shape(), second])
    act(() => {
      useWorkspaceStore.getState().deleteAllNetworkModifiedStatuses()
    })
    const before = summaryValue()
    act(() => {
      expect(nudgeA(302)).toBe(true)
      expect(nudgeA(304)).toBe(true)
      expect(nudgeA(306)).toBe(true)
    })
    expect(list()[0].fields['x']).toBe(306)
    expect(stack().undoStack).toHaveLength(1)
    expect(stack().undoStack[0]).toMatchObject({
      undoCommand: UndoCommandType.SET_ANNOTATIONS,
      description: 'Move Annotation(s)',
    })
    expect(useWorkspaceStore.getState().workspace.networkModified[NET]).toBe(
      true,
    )

    const { result } = renderHook(() => useUndoStack())
    act(() => {
      result.current.undoLastEdit()
    })
    expect(summaryValue()).toEqual(before)
    expect(stack().undoStack).toHaveLength(0)
    act(() => {
      result.current.redoLastEdit()
    })
    expect(list()[0].fields['x']).toBe(306)
  })

  it('another edit, an undo or a redo ends a nudge burst', () => {
    seed([shape(), second])
    act(() => {
      nudgeA(302)
      applyAnnotationUpdates(NET, AnnotationEditLabel.Move, [
        { uuid: UUID_B, patch: { fields: { x: 10 } } },
      ])
      nudgeA(304)
    })
    expect(stack().undoStack).toHaveLength(3)

    const { result } = renderHook(() => useUndoStack())
    act(() => {
      result.current.undoLastEdit()
      result.current.redoLastEdit()
    })
    act(() => {
      nudgeA(306)
    })
    expect(stack().undoStack).toHaveLength(4)
    act(() => {
      result.current.undoLastEdit()
    })
    expect(list()[0].fields['x']).toBe(304)

    act(() => {
      nudgeA(308)
    })
    expect(stack().undoStack).toHaveLength(4)
    act(() => {
      result.current.undoLastEdit()
    })
    expect(list()[0].fields['x']).toBe(304)
  })

  it('a nudge burst stays on its own network', () => {
    seed([shape(), second])
    act(() => {
      nudgeA(302)
      useUndoStore.getState().setUndoStack('other', [])
      nudgeA(304)
    })
    expect(stack().undoStack).toHaveLength(1)
    expect(useUndoStore.getState().undoRedoStacks['other'].undoStack).toEqual(
      [],
    )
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
    seed([shape()], ValueTypeName.ListInteger)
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

  it('an entry persisted as two whole lists still replays', () => {
    const moved = shape({ x: '310.0' })
    seed([moved, second])
    act(() => {
      useUndoStore.getState().setUndoStack(NET, [
        {
          undoCommand: UndoCommandType.SET_ANNOTATIONS,
          description: 'Move Annotation(s)',
          undoParams: [NET, [shape(), second]],
          redoParams: [NET, [moved, second]],
        },
      ])
    })
    const { result } = renderHook(() => useUndoStack())
    act(() => {
      result.current.undoLastEdit()
    })
    expect(summaryValue()).toEqual([shape(), second])
    act(() => {
      result.current.redoLastEdit()
    })
    expect(summaryValue()).toEqual([moved, second])
  })

  it('20 edits beside a 2 MB image keep the undo row under 3 MB', () => {
    const image = pipe({
      type: `${CLASS}.ImageAnnotation`,
      uuid: UUID_C,
      canvas: 'foreground',
      name: 'img',
      x: '0.0',
      y: '0.0',
      z: '2',
      URL: `data:image/png;base64,${'A'.repeat(2 * 1024 * 1024)}`,
      width: '100.0',
      height: '100.0',
    })
    seed([shape(), second, image])
    const states = [summaryValue()]
    for (let i = 1; i <= 20; i++) {
      act(() => {
        if (i % 5 === 0) {
          useAnnotationStore.getState().setSelected(NET, [UUID_C])
          reorderSelectedAnnotations(NET, i % 10 === 0 ? 'back' : 'front')
        } else if (i % 5 === 4) {
          modifyAnnotation(NET, UUID_C, { opacity: i / 20 })
        } else {
          // The image and the shapes take turns moving.
          applyAnnotationUpdates(NET, AnnotationEditLabel.Move, [
            {
              uuid: [UUID_C, UUID_A, UUID_B][i % 3],
              patch: { fields: { x: i * 10, y: i * 5 } },
            },
          ])
        }
      })
      states.push(summaryValue())
    }
    expect(stack().undoStack).toHaveLength(20)
    const row = JSON.stringify({ id: NET, undoRedoStack: stack() })
    expect(row.length).toBeLessThan(3 * 1024 * 1024)

    const { result } = renderHook(() => useUndoStack())
    for (let i = 19; i >= 0; i--) {
      act(() => {
        result.current.undoLastEdit()
      })
      expect(summaryValue()).toEqual(states[i])
    }
    expect(JSON.stringify(stack()).length).toBeLessThan(3 * 1024 * 1024)
    for (let i = 1; i <= 20; i++) {
      act(() => {
        result.current.redoLastEdit()
      })
      expect(summaryValue()).toEqual(states[i])
    }
  })
})

describe('annotation create', () => {
  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useNetworkSummaryStore.getState().deleteAll()
      useViewModelStore.getState().deleteAll()
      useAnnotationStore.getState().remove(NET)
      useAnnotationStore.setState({
        lastStyles: {},
        creating: undefined,
        selected: {},
        propertiesOpen: false,
      })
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
    expect(state.selected[NET]).toEqual([uuid])
    expect(state.propertiesOpen).toBe(true)

    const { result } = renderHook(() => useUndoStack())
    act(() => {
      result.current.undoLastEdit()
    })
    expect(summaryValue()).toEqual(before)
  })

  it('an undeclared __Annotations list is imported as list_of_string', () => {
    const cx2 = [
      { CXVersion: '2.0' },
      { networkAttributes: [{ name: 'n', __Annotations: [shape()] }] },
    ] as unknown as Cx2
    expect(getNetworkProperties(cx2)).toEqual([
      {
        predicateString: '__Annotations',
        value: [shape()],
        dataType: ValueTypeName.ListString,
        subNetworkId: null,
      },
    ])
  })

  it('a stored __Annotations list typed string accepts edits and is written back as list_of_string', () => {
    // Import typed an undeclared list `string` before; such summaries are
    // still in IndexedDB.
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
              value: [shape()],
              dataType: ValueTypeName.String,
              subNetworkId: null,
            },
          ],
        }),
      )
    })
    const declared = () =>
      useNetworkSummaryStore
        .getState()
        .summaries[
          NET
        ].properties.find((p) => p.predicateString === '__Annotations')
    expect(declared()?.dataType).toBe(ValueTypeName.String)

    let uuid: string | undefined
    let renamed = false
    act(() => {
      uuid = createAnnotation(NET, { type: 'Shape', x: 0, y: 0 })
    })
    act(() => {
      renamed = modifyAnnotation(NET, UUID_A, { name: 'renamed' })
    })
    expect(uuid).toBeDefined()
    expect(renamed).toBe(true)
    expect(list()).toHaveLength(2)
    expect(list().find((a) => a.uuid === UUID_A)?.fields.name).toBe('renamed')
    expect(declared()?.dataType).toBe(ValueTypeName.ListString)
    expect(declared()?.value).toHaveLength(2)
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

// Annotation panel commands: group, ungroup, rename. Desktop
// `GroupAnnotationsTask.java:118-163`, `UngroupAnnotationsTask.java:113-137`.
describe('annotation panel edits', () => {
  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useNetworkSummaryStore.getState().deleteAll()
      useViewModelStore.getState().deleteAll()
      useAnnotationStore.getState().remove(NET)
      useAnnotationStore.getState().setSelected(NET, [])
      useWorkspaceStore.getState().deleteAllNetworkModifiedStatuses()
      useWorkspaceStore.getState().setCurrentNetworkId(NET)
      useUiStateStore.getState().setActiveNetworkView('')
    })
  })

  const byUuid = (uuid: string) =>
    list().find((a) => a.uuid.toLowerCase() === uuid.toLowerCase())

  it('groups two selected annotations as one entry and selects the group', () => {
    seed([shape(), second])
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_A, UUID_B])
    })
    let done = false
    act(() => {
      done = groupSelectedAnnotations(NET)
    })
    expect(done).toBe(true)
    const groups = list().filter((a) => a.type === 'Group')
    expect(groups).toHaveLength(1)
    const g = groups[0]
    expect(String(g.fields['memberUUIDs']).split(',').sort()).toEqual(
      [UUID_A, UUID_B].sort(),
    )
    expect(g.fields['name']).toBe('Group 1')
    expect(byUuid(UUID_A)?.fields['parent']).toBe(g.uuid)
    expect(byUuid(UUID_B)?.fields['parent']).toBe(g.uuid)
    expect(useAnnotationStore.getState().selected[NET]).toEqual([g.uuid])
    expect(stack().undoStack).toHaveLength(1)
    expect(stack().undoStack[0].description).toBe('Group Annotations')

    const { result } = renderHook(() => useUndoStack())
    act(() => {
      result.current.undoLastEdit()
    })
    expect(list().filter((a) => a.type === 'Group')).toHaveLength(0)
    expect(byUuid(UUID_A)?.fields['parent']).toBeUndefined()
  })

  it('deleting a group member by member removes the emptied group; one undo restores both', () => {
    seed([
      shape({ parent: UUID_C }),
      shape({ uuid: UUID_B, name: 'B', z: '1', parent: UUID_C }),
      group,
    ])
    const { result } = renderHook(() => useUndoStack())
    const remove = (uuid: string): void =>
      act(() => {
        useAnnotationStore.getState().setSelected(NET, [uuid])
        deleteSelectedAnnotations(NET)
      })

    remove(UUID_A)
    expect(byUuid(UUID_C)?.fields['memberUUIDs']).toBe(UUID_B)
    remove(UUID_B)
    expect(list()).toEqual([])
    expect(stack().undoStack).toHaveLength(2)

    act(() => {
      result.current.undoLastEdit()
    })
    expect(list().map((a) => a.uuid)).toEqual([UUID_B, UUID_C])
    expect(byUuid(UUID_C)?.fields['memberUUIDs']).toBe(UUID_B)
  })

  it('does not group one annotation, or two with different parents', () => {
    seed([shape({ parent: UUID_C }), second, group])
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_A])
    })
    expect(groupSelectedAnnotations(NET)).toBe(false)
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_A, UUID_C])
    })
    expect(groupSelectedAnnotations(NET)).toBe(false)
    expect(stack()?.undoStack ?? []).toHaveLength(0)
  })

  it('a nested group takes the old parent and replaces its members there', () => {
    const outer = '11111111-2222-4333-8444-555555555555'
    seed([
      shape({ parent: outer }),
      shape({ uuid: UUID_B, name: 'B', z: '1', parent: outer }),
      shape({ uuid: UUID_C, name: 'C', z: '2', parent: outer }),
      pipe({
        type: `${CLASS}.GroupAnnotation`,
        uuid: outer,
        canvas: 'foreground',
        name: 'Group 1',
        x: '0',
        y: '0',
        z: '3',
        memberUUIDs: `${UUID_A},${UUID_B},${UUID_C}`,
      }),
    ])
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_A, UUID_B])
      groupSelectedAnnotations(NET)
    })
    const inner = useAnnotationStore.getState().selected[NET][0]
    expect(byUuid(inner)?.fields['parent']).toBe(outer)
    expect(byUuid(inner)?.fields['name']).toBe('Group 2')
    expect(String(byUuid(outer)?.fields['memberUUIDs']).split(',')).toEqual([
      UUID_C,
      inner,
    ])
  })

  it('groups and ungroups a selection holding an Unknown-type annotation', () => {
    seed([shape({ type: 'org.example.Plugin' }), second])
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_A, UUID_B])
    })
    let done = false
    act(() => {
      done = groupSelectedAnnotations(NET)
    })
    expect(done).toBe(true)
    const g = useAnnotationStore.getState().selected[NET][0]
    expect(byUuid(UUID_A)?.type).toBe('Unknown')
    expect(byUuid(UUID_A)?.fields['parent']).toBe(g)

    act(() => {
      done = ungroupSelectedAnnotations(NET)
    })
    expect(done).toBe(true)
    expect(byUuid(g)).toBeUndefined()
    expect(byUuid(UUID_A)?.fields['parent']).toBeUndefined()
  })

  it('ungroups a selected group: members return to its parent, selected', () => {
    seed([shape({ parent: UUID_C }), second, group])
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_C])
    })
    let done = false
    act(() => {
      done = ungroupSelectedAnnotations(NET)
    })
    expect(done).toBe(true)
    expect(byUuid(UUID_C)).toBeUndefined()
    expect(list()).toHaveLength(2)
    expect(byUuid(UUID_A)?.fields['parent']).toBeUndefined()
    expect(
      [...(useAnnotationStore.getState().selected[NET] ?? [])].sort(),
    ).toEqual([UUID_A, UUID_B].sort())
    expect(stack().undoStack).toHaveLength(1)
    expect(stack().undoStack[0].description).toBe('Ungroup Annotations')
  })

  it('ungrouping a group and its nested group selects each member once', () => {
    seed([shape(), second, shape({ uuid: UUID_C, name: 'C', z: '2' })])
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_A, UUID_B])
      groupSelectedAnnotations(NET)
    })
    const inner = useAnnotationStore.getState().selected[NET][0]
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [inner, UUID_C])
      groupSelectedAnnotations(NET)
    })
    const outer = useAnnotationStore.getState().selected[NET][0]
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [inner, outer])
      ungroupSelectedAnnotations(NET)
    })
    const selected = useAnnotationStore.getState().selected[NET]
    expect([...selected].sort()).toEqual([UUID_A, UUID_B, UUID_C].sort())
  })

  it('reorder scoped to one canvas leaves the other canvas alone', () => {
    const UUID_D = 'd0000000-0000-4000-8000-00000000000d'
    seed([
      shape({ z: '0' }),
      shape({ uuid: UUID_B, name: 'F2', z: '1' }),
      shape({ uuid: UUID_C, name: 'B1', canvas: 'background', z: '0' }),
      shape({ uuid: UUID_D, name: 'B2', canvas: 'background', z: '1' }),
    ])
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_D])
    })
    let done = true
    act(() => {
      done = reorderSelectedAnnotations(NET, 'forward', 'foreground')
    })
    expect(done).toBe(false)
    expect(byUuid(UUID_D)?.fields['z']).toBe(1)
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_B, UUID_D])
      reorderSelectedAnnotations(NET, 'forward', 'foreground')
    })
    expect(byUuid(UUID_B)?.fields['z']).toBe(0)
    expect(byUuid(UUID_D)?.fields['z']).toBe(1)
  })

  it('ungroup with no group selected does nothing', () => {
    seed([shape(), second])
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_A])
    })
    expect(ungroupSelectedAnnotations(NET)).toBe(false)
    expect(stack()?.undoStack ?? []).toHaveLength(0)
  })

  it('rename writes the name as one entry; a blank name is ignored', () => {
    seed([shape()])
    act(() => {
      renameAnnotation(NET, UUID_A, '  Box  ')
    })
    expect(byUuid(UUID_A)?.fields['name']).toBe('Box')
    expect(stack().undoStack).toHaveLength(1)
    expect(stack().undoStack[0].description).toBe('Rename Annotation')
    expect(renameAnnotation(NET, UUID_A, '   ')).toBe(false)
    expect(stack().undoStack).toHaveLength(1)
  })

  describe('node-target arrows across MOVE_NODES and SET_ANNOTATIONS undo/redo', () => {
    const seedView = (x: number, y: number): void => {
      const view: NetworkView = {
        id: NET,
        type: 'nodeLink',
        viewId: `${NET}-nodeLink-1`,
        nodeViews: {
          n1: {
            id: 'n1',
            x,
            y,
            values: new Map([
              ['nodeWidth', 40],
              ['nodeHeight', 40],
            ]),
          },
        },
        edgeViews: {},
        selectedNodes: [],
        selectedEdges: [],
        values: new Map(),
      }
      act(() => {
        useViewModelStore.getState().add(NET, view)
      })
    }

    it('undo of MOVE_NODES restores the arrow targetNode to the old centre', () => {
      seed([shape()])
      seedView(10, 20)
      let arrowUuid: string | undefined
      act(() => {
        arrowUuid = createAnnotation(NET, {
          type: 'Arrow',
          x: 0,
          y: 0,
          source: UUID_A,
          target: { kind: 'node', nodeId: 'n1', x: 10, y: 20 },
        })
      })
      expect(arrowUuid).toBeDefined()

      const { result } = renderHook(() => useUndoStack())
      const from = new Map<string, [number, number]>([['n1', [10, 20]]])
      const to = new Map<string, [number, number]>([['n1', [180, 240]]])
      act(() => {
        useViewModelStore.getState().updateNodePositions(NET, to)
        result.current.postEdit(
          UndoCommandType.MOVE_NODES,
          'Move Nodes',
          [NET, from],
          [NET, to],
          NET,
        )
      })
      expect(byUuid(arrowUuid!)?.fields['targetNode']).toBe('180,240')

      act(() => {
        result.current.undoLastEdit()
      })
      expect(byUuid(arrowUuid!)?.fields['targetNode']).toBe('10,20')

      act(() => {
        result.current.redoLastEdit()
      })
      expect(byUuid(arrowUuid!)?.fields['targetNode']).toBe('180,240')
    })

    it('undo and redo of SET_ANNOTATIONS after a node move keep targetNode at the current centre', () => {
      seed([shape()])
      seedView(10, 20)
      let arrowUuid: string | undefined
      act(() => {
        arrowUuid = createAnnotation(NET, {
          type: 'Arrow',
          x: 0,
          y: 0,
          source: UUID_A,
          target: { kind: 'node', nodeId: 'n1', x: 10, y: 20 },
        })
      })
      expect(arrowUuid).toBeDefined()

      // Edit an annotation while n1 is at (10, 20), snapshotting targetNode=10,20.
      act(() => {
        renameAnnotation(NET, UUID_A, 'Renamed')
      })

      // Move n1 afterwards (no undo entry for the arrow rewrite).
      act(() => {
        useViewModelStore
          .getState()
          .updateNodePositions(NET, new Map([['n1', [320, 440]]]))
      })
      expect(byUuid(arrowUuid!)?.fields['targetNode']).toBe('320,440')

      // Undo and redo SET_ANNOTATIONS: both snapshots had 10,20, yet
      // targetNode must stay at n1's current centre (320,440).
      const { result } = renderHook(() => useUndoStack())
      act(() => {
        result.current.undoLastEdit()
      })
      expect(byUuid(UUID_A)?.fields['name']).toBe('Rectangle')
      expect(byUuid(arrowUuid!)?.fields['targetNode']).toBe('320,440')

      act(() => {
        result.current.redoLastEdit()
      })
      expect(byUuid(UUID_A)?.fields['name']).toBe('Renamed')
      expect(byUuid(arrowUuid!)?.fields['targetNode']).toBe('320,440')
    })
  })
})

describe('annotation copy, cut and paste', () => {
  const OTHER = 'annotation-edit-other'
  /** An arrow from A to C */
  const pointing = arrow({ targetAnnotation: UUID_C, targetPoint: undefined })
  const target = shape({ uuid: UUID_C, name: 'C', x: '0.0', y: '0.0', z: '2' })
  const byUuid = (uuid: string, networkId = NET) =>
    useAnnotationStore
      .getState()
      .get(networkId)
      .find((a) => a.uuid === uuid)

  const select = (uuids: string[]): void => {
    act(() => {
      useAnnotationStore.getState().setSelected(NET, uuids)
    })
  }

  const undoRedo = () => renderHook(() => useUndoStack()).result

  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useNetworkSummaryStore.getState().deleteAll()
      useAnnotationStore.getState().remove(NET)
      useAnnotationStore.getState().remove(OTHER)
      useAnnotationStore.getState().setSelected(NET, [])
      useAnnotationStore.getState().setClipboard(undefined)
      useWorkspaceStore.getState().setCurrentNetworkId(NET)
      useUiStateStore.getState().setActiveNetworkView('')
    })
  })

  it('copy with nothing selected copies nothing', () => {
    seed([shape()])
    expect(copySelectedAnnotations(NET)).toBe(false)
    expect(useAnnotationStore.getState().clipboard).toBeUndefined()
    expect(pasteAnnotations(NET)).toBe(false)
  })

  it('paste is one undo entry, offset per paste, selecting the copies', () => {
    seed([shape(), target, pointing])
    select([UUID_A, UUID_B])
    expect(copySelectedAnnotations(NET)).toBe(true)
    // The copy itself is no edit
    expect(stack()?.undoStack ?? []).toHaveLength(0)

    act(() => {
      pasteAnnotations(NET)
    })
    expect(list()).toHaveLength(5)
    expect(stack().undoStack).toHaveLength(1)
    expect(stack().undoStack[0]).toMatchObject({
      undoCommand: UndoCommandType.SET_ANNOTATIONS,
      description: 'Paste Annotation(s)',
    })
    const pasted = useAnnotationStore.getState().selected[NET]
    expect(pasted).toHaveLength(2)
    expect(pasted).not.toContain(UUID_A)
    const [shapeCopy, arrowCopy] = pasted.map((uuid) => byUuid(uuid)!)
    expect(shapeCopy.fields['x']).toBe(315)
    expect(shapeCopy.fields['y']).toBe(665.5)
    // C was not copied: the arrow copy runs from A's copy to C itself.
    expect(arrowCopy.type).toBe('Arrow')
    expect(arrowCopy.fields['sourceAnnotation']).toBe(shapeCopy.uuid)
    expect(arrowCopy.fields['targetAnnotation']).toBe(UUID_C)

    act(() => {
      pasteAnnotations(NET)
    })
    const again = byUuid(useAnnotationStore.getState().selected[NET][0])!
    expect(again.fields['x']).toBe(330)

    const undo = undoRedo()
    act(() => {
      undo.current.undoLastEdit()
    })
    expect(list()).toHaveLength(5)
    act(() => {
      undo.current.undoLastEdit()
    })
    expect(list()).toHaveLength(3)
    act(() => {
      undo.current.redoLastEdit()
    })
    expect(list()).toHaveLength(5)
  })

  it('cut removes as one undo entry; undo restores the originals', () => {
    seed([shape(), second, group])
    const before = summaryValue()
    select([UUID_C])
    act(() => {
      expect(cutSelectedAnnotations(NET)).toBe(true)
    })
    expect(list()).toHaveLength(0)
    expect(useAnnotationStore.getState().selected[NET]).toEqual([])
    expect(stack().undoStack).toHaveLength(1)
    expect(stack().undoStack[0].description).toBe('Cut Annotation(s)')

    // The first paste after a cut lands where the originals were.
    act(() => {
      pasteAnnotations(NET)
    })
    expect(list()).toHaveLength(3)
    const [groupCopy] = useAnnotationStore.getState().selected[NET]
    expect(byUuid(groupCopy)?.type).toBe('Group')
    expect(
      list().find((a) => a.fields['name'] === 'Rectangle')?.fields['x'],
    ).toBe(300)

    const undo = undoRedo()
    act(() => {
      undo.current.undoLastEdit()
      undo.current.undoLastEdit()
    })
    expect(summaryValue()).toEqual(before)
    act(() => {
      undo.current.redoLastEdit()
    })
    expect(list()).toHaveLength(0)
  })

  it('pasted node arrows stay bound to the same node on every paste', () => {
    seed([shape(), nodeArrow])
    seedNodeView()
    select([UUID_A, UUID_B])
    copySelectedAnnotations(NET)
    for (let i = 0; i < 3; i++) {
      act(() => {
        pasteAnnotations(NET)
      })
      const copy = useAnnotationStore
        .getState()
        .selected[NET].map((uuid) => byUuid(uuid)!)
        .find((a) => a.type === 'Arrow')!
      expect(copy.fields['targetNode']).toBe('100,100')
      expect(useAnnotationStore.getState().arrowNodes[NET]?.[copy.uuid]).toBe(
        'n2',
      )
    }
  })

  it('a cut node arrow pastes back bound to its node', () => {
    seed([shape(), nodeArrow])
    seedNodeView()
    select([UUID_A, UUID_B])
    act(() => {
      cutSelectedAnnotations(NET)
    })
    act(() => {
      pasteAnnotations(NET)
    })
    const copy = list().find((a) => a.type === 'Arrow')!
    expect(useAnnotationStore.getState().arrowNodes[NET]?.[copy.uuid]).toBe(
      'n2',
    )
  })

  it('pastes into another network, keeping arrows between the copies', () => {
    seed([shape(), pointing, target])
    act(() => {
      useNetworkSummaryStore.getState().add(
        OTHER,
        createNetworkSummary({
          networkId: OTHER,
          name: 'other',
          nodeCount: 0,
          edgeCount: 0,
          properties: [],
        }),
      )
    })
    select([UUID_A, UUID_B, UUID_C])
    copySelectedAnnotations(NET)
    act(() => {
      useWorkspaceStore.getState().setCurrentNetworkId(OTHER)
      pasteAnnotations(OTHER)
    })
    const pasted = useAnnotationStore.getState().get(OTHER)
    expect(pasted).toHaveLength(3)
    const copies = new Set(pasted.map((a) => a.uuid))
    const arrowCopy = pasted.find((a) => a.type === 'Arrow')!
    expect(copies.has(String(arrowCopy.fields['sourceAnnotation']))).toBe(true)
    expect(copies.has(String(arrowCopy.fields['targetAnnotation']))).toBe(true)
    // No offset for the first paste into another network
    expect(
      pasted.find((a) => a.fields['name'] === 'Rectangle')?.fields['x'],
    ).toBe(300)

    const undo = undoRedo()
    act(() => {
      undo.current.undoLastEdit()
    })
    expect(useAnnotationStore.getState().get(OTHER)).toHaveLength(0)
    expect(list()).toHaveLength(3)
  })
})

describe('annotation duplicate', () => {
  /** An arrow from A to C */
  const pointing = arrow({ targetAnnotation: UUID_C, targetPoint: undefined })
  const target = shape({ uuid: UUID_C, name: 'C', x: '0.0', y: '0.0', z: '2' })
  const byUuid = (uuid: string) => list().find((a) => a.uuid === uuid)
  const selection = () => useAnnotationStore.getState().selected[NET]

  const select = (uuids: string[]): void => {
    act(() => {
      useAnnotationStore.getState().setSelected(NET, uuids)
    })
  }

  const duplicate = (): boolean => {
    let done = false
    act(() => {
      done = duplicateSelectedAnnotations(NET)
    })
    return done
  }

  const undoRedo = () => renderHook(() => useUndoStack()).result

  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useNetworkSummaryStore.getState().deleteAll()
      useAnnotationStore.getState().remove(NET)
      useAnnotationStore.getState().setSelected(NET, [])
      useAnnotationStore.getState().setClipboard(undefined)
      useWorkspaceStore.getState().setCurrentNetworkId(NET)
      useUiStateStore.getState().setActiveNetworkView('')
    })
  })

  it('with nothing selected duplicates nothing', () => {
    seed([shape()])
    expect(duplicate()).toBe(false)
    expect(list()).toHaveLength(1)
    expect(stack()?.undoStack ?? []).toHaveLength(0)
  })

  it('a shape: +15,+15, in front, selected, one undo entry', () => {
    seed([shape(), second])
    select([UUID_A])
    expect(duplicate()).toBe(true)
    expect(list()).toHaveLength(3)
    const [copyUuid] = selection()
    expect(selection()).toHaveLength(1)
    expect(copyUuid).not.toBe(UUID_A)
    const copy = byUuid(copyUuid)!
    expect(copy.fields['x']).toBe(315)
    expect(copy.fields['y']).toBe(665.5)
    expect(copy.canvas).toBe(byUuid(UUID_A)!.canvas)
    // In front of everything on its canvas
    const zs = list()
      .filter((a) => a.canvas === copy.canvas)
      .map((a) => Number(a.fields['z']))
    expect(Number(copy.fields['z'])).toBe(Math.min(...zs))
    expect(stack().undoStack).toHaveLength(1)
    expect(stack().undoStack[0]).toMatchObject({
      undoCommand: UndoCommandType.SET_ANNOTATIONS,
      description: 'Duplicate Annotation(s)',
    })
    // The clipboard is untouched
    expect(useAnnotationStore.getState().clipboard).toBeUndefined()

    const undo = undoRedo()
    act(() => {
      undo.current.undoLastEdit()
    })
    expect(list()).toHaveLength(2)
    expect(byUuid(copyUuid)).toBeUndefined()
  })

  it('a group: copies its members and remaps memberUUIDs', () => {
    seed([shape(), second, group])
    select([UUID_C])
    expect(duplicate()).toBe(true)
    expect(list()).toHaveLength(6)
    const [groupCopy] = selection()
    expect(selection()).toHaveLength(1)
    const members = String(byUuid(groupCopy)!.fields['memberUUIDs'])
      .split(',')
      .filter((m) => m !== '')
    expect(members).toHaveLength(2)
    members.forEach((m) => {
      expect([UUID_A, UUID_B]).not.toContain(m)
      expect(byUuid(m)).toBeDefined()
    })
    // The original group keeps its own members
    expect(byUuid(UUID_C)!.fields['memberUUIDs']).toBe(`${UUID_A},${UUID_B}`)

    const undo = undoRedo()
    act(() => {
      undo.current.undoLastEdit()
    })
    expect(list()).toHaveLength(3)
  })

  it('a node arrow copy stays bound to the same node', () => {
    seed([shape(), nodeArrow])
    seedNodeView()
    select([UUID_A, UUID_B])
    expect(duplicate()).toBe(true)
    const copy = selection()
      .map((u) => byUuid(u)!)
      .find((a) => a.type === 'Arrow')!
    expect(copy.fields['targetNode']).toBe('100,100')
    expect(useAnnotationStore.getState().arrowNodes[NET]?.[copy.uuid]).toBe(
      'n2',
    )
  })

  it('an arrow between two selected annotations points at the copies', () => {
    seed([shape(), pointing, target])
    select([UUID_A, UUID_B, UUID_C])
    expect(duplicate()).toBe(true)
    expect(list()).toHaveLength(6)
    const copies = new Set(selection())
    expect(copies.size).toBe(3)
    const arrowCopy = [...copies]
      .map((u) => byUuid(u)!)
      .find((a) => a.type === 'Arrow')!
    expect(copies.has(String(arrowCopy.fields['sourceAnnotation']))).toBe(true)
    expect(copies.has(String(arrowCopy.fields['targetAnnotation']))).toBe(true)

    const undo = undoRedo()
    act(() => {
      undo.current.undoLastEdit()
    })
    expect(list()).toHaveLength(3)
  })

  it('an arrow whose source was not selected is not duplicated', () => {
    seed([shape(), pointing, target])
    select([UUID_B, UUID_C])
    expect(duplicate()).toBe(true)
    // Only C is copied, as in Desktop
    expect(list()).toHaveLength(4)
    expect(selection()).toHaveLength(1)
    const copy = byUuid(selection()[0])!
    expect(copy.fields['name']).toBe('C')
    expect(list().filter((a) => a.type === 'Arrow')).toHaveLength(1)
  })
})

describe('annotation style copy and paste', () => {
  const styled = shape({
    shapeType: 'ELLIPSE',
    fillColor: '-65536',
    fillOpacity: '50.0',
    edgeColor: '-16776961',
    edgeOpacity: '80.0',
    edgeThickness: '3.0',
  })
  const bounded = pipe({
    type: `${CLASS}.BoundedTextAnnotation`,
    uuid: UUID_C,
    canvas: 'foreground',
    name: 'Label',
    x: '5.0',
    y: '6.0',
    z: '2',
    width: '40.0',
    height: '20.0',
    shapeType: 'RECTANGLE',
    edgeThickness: '1.0',
    text: 'Label',
    fontSize: '12',
    color: '-16777216',
  })
  const byUuid = (uuid: string) => list().find((a) => a.uuid === uuid)!

  const select = (uuids: string[]): void => {
    act(() => {
      useAnnotationStore.getState().setSelected(NET, uuids)
    })
  }

  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useNetworkSummaryStore.getState().deleteAll()
      useAnnotationStore.getState().remove(NET)
      useAnnotationStore.getState().setStyleClipboard(undefined)
      useWorkspaceStore.getState().setCurrentNetworkId(NET)
    })
  })

  it('copies the style of exactly one selected annotation', () => {
    seed([styled, arrow()])
    select([UUID_A, UUID_B])
    expect(copySelectedAnnotationStyle(NET)).toBe(false)
    expect(useAnnotationStore.getState().styleClipboard).toBeUndefined()
    select([UUID_A])
    expect(copySelectedAnnotationStyle(NET)).toBe(true)
    expect(useAnnotationStore.getState().styleClipboard?.type).toBe('Shape')
    // The copy itself is no edit
    expect(stack()?.undoStack ?? []).toHaveLength(0)
  })

  it('pastes a shape style onto bounded text: shared keys only, one undo entry', () => {
    seed([styled, bounded])
    select([UUID_A])
    copySelectedAnnotationStyle(NET)
    const before = byUuid(UUID_C).fields
    select([UUID_C])
    act(() => {
      expect(pasteAnnotationStyle(NET)).toBe(true)
    })
    const after = byUuid(UUID_C).fields
    const source = byUuid(UUID_A).fields
    for (const key of [
      'shapeType',
      'fillColor',
      'fillOpacity',
      'edgeColor',
      'edgeOpacity',
      'edgeThickness',
    ]) {
      expect(after[key]).toEqual(source[key])
    }
    for (const key of [
      'x',
      'y',
      'width',
      'height',
      'name',
      'text',
      'fontSize',
      'color',
    ]) {
      expect(after[key]).toEqual(before[key])
    }
    expect(stack().undoStack).toHaveLength(1)
    expect(stack().undoStack[0]).toMatchObject({
      undoCommand: UndoCommandType.SET_ANNOTATIONS,
      description: 'Modify Annotation',
    })
    const undo = renderHook(() => useUndoStack()).result
    act(() => {
      undo.current.undoLastEdit()
    })
    expect(byUuid(UUID_C).fields).toEqual(before)
  })

  it('a fill-less source clears the target fill', () => {
    seed([shape({ uuid: UUID_B, name: 'B', z: '1' }), styled])
    select([UUID_B])
    copySelectedAnnotationStyle(NET)
    select([UUID_A])
    act(() => {
      pasteAnnotationStyle(NET)
    })
    expect(byUuid(UUID_A).fields['fillColor']).toBeUndefined()
    expect(byUuid(UUID_A).fields['shapeType']).toBe('RECTANGLE')
  })

  it('pasting an arrow style onto a shape is a no-op', () => {
    seed([styled, arrow({ lineColor: '-65536', lineThickness: '4.0' })])
    const before = summaryValue()
    select([UUID_B])
    copySelectedAnnotationStyle(NET)
    select([UUID_A])
    expect(canPasteAnnotationStyle(NET)).toBe(false)
    act(() => {
      expect(pasteAnnotationStyle(NET)).toBe(false)
    })
    expect(summaryValue()).toEqual(before)
    expect(stack()?.undoStack ?? []).toHaveLength(0)
  })
})

describe('annotation multi-selection modify', () => {
  const legacy = shape({
    uuid: UUID_B,
    name: 'Legacy',
    z: '1',
    fillType: 'LinearGradient',
    orientation: 'horizontal',
    color1: '-1',
    position1: '0.0',
    color2: '-52429',
    position2: '1.0',
  })
  const byUuid = (uuid: string) => list().find((a) => a.uuid === uuid)!

  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useNetworkSummaryStore.getState().deleteAll()
      useAnnotationStore.getState().remove(NET)
      useAnnotationStore.setState({ lastStyles: {} })
      useMessageStore.getState().resetMessages()
      useWorkspaceStore.getState().setCurrentNetworkId(NET)
    })
  })

  it('a multi-annotation modify is one undo entry', () => {
    seed([shape({ fillColor: '-65536' }), legacy])
    const before = summaryValue()
    act(() => {
      expect(
        modifyAnnotations(NET, [UUID_A, UUID_B], { fillColor: -16711936 }),
      ).toBe(true)
    })
    expect(byUuid(UUID_A).fields['fillColor']).toBe(-16711936)
    expect(byUuid(UUID_B).fields['fillColor']).toBe(-16711936)
    // The pre-3.8 gradient is rewritten, so the new fill shows.
    expect(byUuid(UUID_B).fields['fillType']).toBeUndefined()
    expect(byUuid(UUID_B).fields['color1']).toBeUndefined()
    expect(stack().undoStack).toHaveLength(1)
    expect(stack().undoStack[0]).toMatchObject({
      undoCommand: UndoCommandType.SET_ANNOTATIONS,
      description: AnnotationEditLabel.Modify,
    })
    expect(useAnnotationStore.getState().lastStyles.Shape?.['fillColor']).toBe(
      -16711936,
    )

    const after = summaryValue()
    const { result } = renderHook(() => useUndoStack())
    act(() => {
      result.current.undoLastEdit()
    })
    expect(summaryValue()).toEqual(before)
    expect(byUuid(UUID_A).fields['fillColor']).toBe(-65536)
    expect(byUuid(UUID_B).fields['fillType']).toBe('LinearGradient')
    act(() => {
      result.current.redoLastEdit()
    })
    expect(summaryValue()).toEqual(after)
  })

  it('a rejected batch writes nothing and tells the user why', () => {
    seed([shape(), second])
    const before = summaryValue()
    act(() => {
      expect(
        modifyAnnotations(NET, [UUID_A, 'no-such-uuid'], { fillColor: -1 }),
      ).toBe(false)
    })
    expect(summaryValue()).toEqual(before)
    expect(stack()?.undoStack ?? []).toHaveLength(0)
    const messages = useMessageStore.getState().messages
    expect(messages).toHaveLength(1)
    expect(messages[0].severity).toBe('error')
    expect(messages[0].message).toContain('no-such-uuid')
  })
})

describe('rejected canvas edits', () => {
  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useNetworkSummaryStore.getState().deleteAll()
      useAnnotationStore.getState().remove(NET)
      useAnnotationStore.setState({ lastStyles: {} })
      useMessageStore.getState().resetMessages()
      useWorkspaceStore.getState().setCurrentNetworkId(NET)
    })
    // A `list_of_integer` `__Annotations` is read-only: every write is rejected.
    seed([shape()], ValueTypeName.ListInteger)
  })

  const messages = () => useMessageStore.getState().messages

  it('a rejected create posts one message', () => {
    let uuid: string | undefined = 'unset'
    act(() => {
      uuid = createAnnotation(NET, { type: 'Shape', x: 0, y: 0 })
    })
    expect(uuid).toBeUndefined()
    expect(messages()).toHaveLength(1)
    expect(messages()[0].severity).toBe('error')
    expect(messages()[0].message).toContain('Could not create shape annotation')
  })

  it('a rejected drag posts one message', () => {
    act(() => {
      expect(
        applyAnnotationUpdates(NET, AnnotationEditLabel.Move, [
          { uuid: UUID_A, patch: { fields: { x: 10 } } },
        ]),
      ).toBe(false)
    })
    expect(list()[0].fields['x']).toBe(300)
    expect(messages()).toHaveLength(1)
    expect(messages()[0].message).toContain('Could not move annotation(s)')
  })

  it('a caller-supplied onRejected replaces the default message', () => {
    const heard = vi.fn()
    act(() => {
      applyAnnotationUpdates(
        NET,
        AnnotationEditLabel.Move,
        [{ uuid: UUID_A, patch: { fields: { x: 10 } } }],
        heard,
      )
    })
    expect(heard).toHaveBeenCalledTimes(1)
    expect(messages()).toHaveLength(0)
  })
})
