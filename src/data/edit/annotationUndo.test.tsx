/**
 * Annotation undo against the rest of the app: network summary edits,
 * `annotation:changed` listeners, App API arrow retargets, node moves and
 * arrow-key nudges.
 */
import { act, renderHook } from '@testing-library/react'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import { annotationApi } from '../../app-api/core/annotationApi'
import { initEventBus } from '../../app-api/event-bus/initEventBus'
import {
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from '../../models/AnnotationModel/impl/testFixtures'
import { createNetworkSummary } from '../../models/NetworkSummaryModel/impl/networkSummaryImpl'
import { UndoCommandType } from '../../models/StoreModel/UndoStoreModel'
import { ValueTypeName } from '../../models/TableModel/ValueTypeName'
import type { NetworkView } from '../../models/ViewModel'
import { useAnnotationStore } from '../hooks/stores/AnnotationStore'
import { useNetworkSummaryStore } from '../hooks/stores/NetworkSummaryStore'
import { useUiStateStore } from '../hooks/stores/UiStateStore'
import { useUndoStore } from '../hooks/stores/UndoStore'
import { useViewModelStore } from '../hooks/stores/ViewModelStore'
import { useWorkspaceStore } from '../hooks/stores/WorkspaceStore'
import { useUndoStack } from '../hooks/useUndoStack'
import {
  createAnnotation,
  groupSelectedAnnotations,
  nudgeAnnotations,
  renameAnnotation,
  replayAnnotationSnapshot,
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

const NET = 'annotation-undo-net'

const second = shape({ uuid: UUID_B, name: 'B', x: '0.0', y: '0.0', z: '1' })

const seed = (strings: string[]): void => {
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
            dataType: ValueTypeName.ListString,
            subNetworkId: null,
          },
        ],
      }),
    )
  })
}

/** A view of NET with n1 at 100,200 and n2 at 900,900. */
const seedView = (): void => {
  const node = (id: string, x: number, y: number) => ({
    id,
    x,
    y,
    values: new Map<any, any>([
      ['nodeWidth', 40],
      ['nodeHeight', 40],
    ]),
  })
  const view: NetworkView = {
    id: NET,
    type: 'nodeLink',
    viewId: `${NET}-nodeLink-1`,
    nodeViews: { n1: node('n1', 100, 200), n2: node('n2', 900, 900) },
    edgeViews: {},
    selectedNodes: [],
    selectedEdges: [],
    values: new Map(),
  }
  act(() => {
    useViewModelStore.getState().add(NET, view)
  })
}

/** An arrow from A to n1; returns its uuid. */
const arrowToN1 = (): string => {
  let uuid: string | undefined
  act(() => {
    uuid = createAnnotation(NET, {
      type: 'Arrow',
      x: 0,
      y: 0,
      source: UUID_A,
      target: { kind: 'node', nodeId: 'n1', x: 100, y: 200 },
    })
  })
  expect(uuid).toBeDefined()
  return uuid!
}

const stack = () => useUndoStore.getState().undoRedoStacks[NET]
const labels = (): string[] => stack().undoStack.map((e) => e.description)
const list = () => useAnnotationStore.getState().get(NET)
const byUuid = (uuid: string) =>
  list().find((a) => a.uuid.toLowerCase() === uuid.toLowerCase())
const summary = () => useNetworkSummaryStore.getState().summaries[NET]

const moveNode = (id: string, x: number, y: number): void => {
  act(() => {
    useViewModelStore
      .getState()
      .updateNodePositions(NET, new Map([[id, [x, y]]]))
  })
}

describe('annotation undo', () => {
  beforeAll(() => {
    initEventBus()
  })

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

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('undo and redo of a network summary edit leave __Annotations alone', () => {
    seed([shape()])
    seedView()
    const arrowUuid = arrowToN1()
    const { result } = renderHook(() => useUndoStack())

    const before = summary()
    const edited = { ...before, description: 'edited' }
    act(() => {
      result.current.postEdit(
        UndoCommandType.SET_NETWORK_SUMMARY,
        'Update network summary',
        [NET, before],
        [NET, edited],
        NET,
      )
      useNetworkSummaryStore.getState().update(NET, edited)
    })

    // A move with no undo entry (a service-app layout, the App API default).
    moveNode('n1', 500, 500)
    expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('500,500')

    act(() => {
      result.current.undoLastEdit()
    })
    expect(summary().description).toBe(before.description)
    expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('500,500')
    expect(
      useAnnotationStore
        .getState()
        .resolveArrowNodes(
          NET,
          useViewModelStore.getState().viewModels[NET][0],
        )[arrowUuid.toLowerCase()],
    ).toBe('n1')

    act(() => {
      result.current.redoLastEdit()
    })
    expect(summary().description).toBe('edited')
    expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('500,500')
  })

  it('an annotation write inside an annotation:changed listener is undone in order', () => {
    seed([shape()])
    const restyle = (e: Event): void => {
      const { addedIds } = (e as CustomEvent).detail
      for (const uuid of addedIds) {
        annotationApi.updateAnnotation(NET, uuid, {
          fields: { name: 'Styled' },
        })
      }
    }
    window.addEventListener('annotation:changed', restyle)
    try {
      act(() => {
        const added = annotationApi.addAnnotation(NET, {
          uuid: UUID_C,
          type: 'Shape',
          canvas: 'background',
          fields: {
            name: 'C',
            x: 0,
            y: 0,
            width: 1,
            height: 1,
            shapeType: 'ELLIPSE',
          },
        })
        expect(added.success).toBe(true)
      })
    } finally {
      window.removeEventListener('annotation:changed', restyle)
    }
    expect(byUuid(UUID_C)?.fields['name']).toBe('Styled')
    expect(labels()).toEqual(['Add Annotation(s)', 'Modify Annotation'])

    const { result } = renderHook(() => useUndoStack())
    act(() => {
      result.current.undoLastEdit()
    })
    expect(byUuid(UUID_C)?.fields['name']).toBe('C')
    act(() => {
      result.current.undoLastEdit()
    })
    expect(byUuid(UUID_C)).toBeUndefined()
    expect(list()).toHaveLength(1)

    act(() => {
      result.current.redoLastEdit()
    })
    expect(byUuid(UUID_C)?.fields['name']).toBe('C')
    act(() => {
      result.current.redoLastEdit()
    })
    expect(byUuid(UUID_C)?.fields['name']).toBe('Styled')
  })

  it('undo of an App API arrow retarget works after a node moved', () => {
    seed([shape()])
    seedView()
    const arrowUuid = arrowToN1()
    const { result } = renderHook(() => useUndoStack())

    act(() => {
      const updated = annotationApi.updateAnnotation(NET, arrowUuid, {
        fields: { targetNode: '900,900' },
      })
      expect(updated.success).toBe(true)
    })
    expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('900,900')

    // The user drags n2, which the arrow now follows.
    const from = new Map<string, [number, number]>([['n2', [900, 900]]])
    const to = new Map<string, [number, number]>([['n2', [950, 950]]])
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
    expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('950,950')

    act(() => {
      result.current.undoLastEdit()
    })
    expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('900,900')
    act(() => {
      result.current.undoLastEdit()
    })
    expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('100,200')

    // The arrow follows n1 again.
    moveNode('n1', 120, 220)
    expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('120,220')

    act(() => {
      result.current.redoLastEdit()
    })
    expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('900,900')
    moveNode('n2', 910, 910)
    expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('910,910')
  })

  const nudge = (uuid: string, x: number): boolean =>
    nudgeAnnotations(NET, [{ uuid, patch: { fields: { x } } }])

  it('nudges of different annotations are separate undo entries', () => {
    seed([shape(), second])
    act(() => {
      expect(nudge(UUID_A, 302)).toBe(true)
      expect(nudge(UUID_B, 2)).toBe(true)
    })
    expect(stack().undoStack).toHaveLength(2)

    const { result } = renderHook(() => useUndoStack())
    act(() => {
      result.current.undoLastEdit()
    })
    expect(byUuid(UUID_B)?.fields['x']).toBe(0)
    expect(byUuid(UUID_A)?.fields['x']).toBe(302)
  })

  it('a nudge after a pause starts a new undo entry', () => {
    seed([shape(), second])
    const now = vi.spyOn(Date, 'now')
    now.mockReturnValue(1_000_000)
    act(() => {
      nudge(UUID_A, 302)
    })
    now.mockReturnValue(1_000_300)
    act(() => {
      nudge(UUID_A, 304)
    })
    expect(stack().undoStack).toHaveLength(1)

    now.mockReturnValue(1_010_000)
    act(() => {
      nudge(UUID_A, 306)
    })
    expect(stack().undoStack).toHaveLength(2)

    const { result } = renderHook(() => useUndoStack())
    act(() => {
      result.current.undoLastEdit()
    })
    expect(byUuid(UUID_A)?.fields['x']).toBe(304)
  })

  it('one undo fires annotation:changed once when an arrow follows a node', () => {
    seed([shape()])
    seedView()
    const arrowUuid = arrowToN1()
    act(() => {
      renameAnnotation(NET, UUID_A, 'Renamed')
    })
    moveNode('n1', 320, 440)

    const events: unknown[] = []
    const record = (e: Event): void => {
      events.push((e as CustomEvent).detail)
    }
    window.addEventListener('annotation:changed', record)
    const { result } = renderHook(() => useUndoStack())
    try {
      act(() => {
        result.current.undoLastEdit()
      })
    } finally {
      window.removeEventListener('annotation:changed', record)
    }
    expect(byUuid(UUID_A)?.fields['name']).toBe('Rectangle')
    expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('320,440')
    expect(events).toEqual([
      { networkId: NET, addedIds: [], updatedIds: [UUID_A], removedIds: [] },
    ])
  })

  describe('with an annotation:changed listener that writes', () => {
    type Detail = {
      addedIds: string[]
      updatedIds: string[]
      removedIds: string[]
    }

    /** Runs `run` while `listener` hears annotation:changed. */
    const listening = (
      listener: (detail: Detail) => void,
      run: () => void,
    ): void => {
      const handler = (e: Event): void => listener((e as CustomEvent).detail)
      window.addEventListener('annotation:changed', handler)
      try {
        act(run)
      } finally {
        window.removeEventListener('annotation:changed', handler)
      }
    }

    let markers = 0
    const addMarker = (): void => {
      markers += 1
      const added = annotationApi.addAnnotation(NET, {
        type: 'Shape',
        canvas: 'background',
        fields: {
          name: `Marker ${markers}`,
          x: 0,
          y: 0,
          width: 1,
          height: 1,
          shapeType: 'ELLIPSE',
        },
      })
      expect(added.success).toBe(true)
    }

    const strings = (): string[] => list().map((a) => a.raw)

    const undoTimes = (count: number): void => {
      const { result } = renderHook(() => useUndoStack())
      for (let i = 0; i < count; i++) {
        act(() => {
          result.current.undoLastEdit()
        })
      }
    }

    const redoTimes = (count: number): void => {
      const { result } = renderHook(() => useUndoStack())
      for (let i = 0; i < count; i++) {
        act(() => {
          result.current.redoLastEdit()
        })
      }
    }

    it('ungroup records each of its writes around the listener adds', () => {
      seed([shape(), second])
      act(() => {
        useAnnotationStore.getState().setSelected(NET, [UUID_A, UUID_B])
        expect(groupSelectedAnnotations(NET)).toBe(true)
      })
      const groupUuid = list().find((a) => a.type === 'Group')?.uuid
      expect(groupUuid).toBeDefined()
      act(() => {
        useAnnotationStore.getState().setSelected(NET, [groupUuid!])
        useUndoStore.getState().deleteAllStacks()
      })
      const start = strings()

      // Adds a marker after each write that adds none: the member update,
      // then the group delete.
      listening(
        (detail) => {
          if (detail.addedIds.length === 0) addMarker()
        },
        () => {
          expect(ungroupSelectedAnnotations(NET)).toBe(true)
        },
      )
      const end = strings()
      expect(end).toHaveLength(4)
      expect(byUuid(groupUuid!)).toBeUndefined()
      expect(labels()).toEqual([
        'Ungroup Annotations',
        'Add Annotation(s)',
        'Ungroup Annotations',
        'Add Annotation(s)',
      ])

      undoTimes(4)
      expect(strings()).toEqual(start)
      // A replay that throws is discarded and never reaches the redo stack.
      expect(stack().redoStack).toHaveLength(4)
      redoTimes(4)
      expect(strings()).toEqual(end)
      expect(stack().undoStack).toHaveLength(4)
    })

    it('a merged nudge amends the move, not the entry of a listener add', () => {
      seed([shape(), second])
      const start = strings()
      const now = vi.spyOn(Date, 'now')
      now.mockReturnValue(1_000_000)
      act(() => {
        expect(nudge(UUID_A, 302)).toBe(true)
      })
      now.mockReturnValue(1_000_300)
      listening(
        (detail) => {
          if (detail.addedIds.length === 0) addMarker()
        },
        () => {
          expect(nudge(UUID_A, 304)).toBe(true)
        },
      )
      expect(labels()).toEqual(['Move Annotation(s)', 'Add Annotation(s)'])
      expect(list()).toHaveLength(3)

      undoTimes(1)
      expect(list()).toHaveLength(2)
      expect(byUuid(UUID_A)?.fields['x']).toBe(304)
      undoTimes(1)
      expect(strings()).toEqual(start)
      redoTimes(2)
      expect(list()).toHaveLength(3)
      expect(byUuid(UUID_A)?.fields['x']).toBe(304)
    })

    it('a merged nudge amends the move, not the entry of a listener update', () => {
      seed([shape(), second])
      const start = strings()
      const now = vi.spyOn(Date, 'now')
      now.mockReturnValue(1_000_000)
      act(() => {
        expect(nudge(UUID_A, 302)).toBe(true)
      })
      now.mockReturnValue(1_000_300)
      let renamed = false
      listening(
        () => {
          if (renamed) return
          renamed = true
          const updated = annotationApi.updateAnnotation(NET, UUID_B, {
            fields: { name: 'Heard' },
          })
          expect(updated.success).toBe(true)
        },
        () => {
          expect(nudge(UUID_A, 304)).toBe(true)
        },
      )
      expect(labels()).toEqual(['Move Annotation(s)', 'Modify Annotation'])

      undoTimes(1)
      expect(byUuid(UUID_B)?.fields['name']).toBe('B')
      expect(byUuid(UUID_A)?.fields['x']).toBe(304)
      undoTimes(1)
      expect(strings()).toEqual(start)
    })

    it('a nudge after a listener entry starts a new move entry', () => {
      seed([shape(), second])
      const start = strings()
      const now = vi.spyOn(Date, 'now')
      now.mockReturnValue(1_000_000)
      listening(
        (detail) => {
          if (detail.addedIds.length === 0) addMarker()
        },
        () => {
          expect(nudge(UUID_A, 302)).toBe(true)
          now.mockReturnValue(1_000_300)
          expect(nudge(UUID_A, 304)).toBe(true)
        },
      )
      expect(labels()).toEqual([
        'Move Annotation(s)',
        'Add Annotation(s)',
        'Move Annotation(s)',
        'Add Annotation(s)',
      ])

      undoTimes(4)
      expect(strings()).toEqual(start)
      expect(stack().redoStack).toHaveLength(4)
    })

    it.each(['updateAnnotation', 'updateAnnotations'] as const)(
      'a listener entry during an arrow retarget by %s records the new node',
      (method) => {
        seed([shape(), second])
        seedView()
        const arrowUuid = arrowToN1()
        const fields = { targetNode: '900,900' }

        let renamed = false
        listening(
          (detail) => {
            if (renamed || !detail.updatedIds.includes(arrowUuid)) return
            renamed = true
            const updated = annotationApi.updateAnnotation(NET, UUID_B, {
              fields: { name: 'Heard' },
            })
            expect(updated.success).toBe(true)
          },
          () => {
            const updated =
              method === 'updateAnnotation'
                ? annotationApi.updateAnnotation(NET, arrowUuid, { fields })
                : annotationApi.updateAnnotations(NET, [
                    { uuid: arrowUuid, patch: { fields } },
                  ])
            expect(updated.success).toBe(true)
          },
        )
        expect(renamed).toBe(true)
        expect(labels().slice(-2)).toEqual([
          'Modify Annotation',
          'Modify Annotation',
        ])

        // Undo of the listener's rename leaves the arrow on n2.
        undoTimes(1)
        expect(byUuid(UUID_B)?.fields['name']).toBe('B')
        expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('900,900')
        moveNode('n2', 910, 910)
        expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('910,910')

        // Undo of the retarget puts it back on n1.
        undoTimes(1)
        expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('100,200')
        moveNode('n1', 120, 220)
        expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('120,220')
      },
    )

    it('a listener entry during a restore records the restored bindings', () => {
      seed([shape(), second])
      seedView()
      const arrowUuid = arrowToN1()
      const arrowKey = arrowUuid.toLowerCase()
      act(() => {
        const updated = annotationApi.updateAnnotation(NET, arrowUuid, {
          fields: { targetNode: '900,900' },
        })
        expect(updated.success).toBe(true)
      })
      const retarget = stack().undoStack.at(-1)!

      let heard = false
      let addedUuid: string | undefined
      listening(
        () => {
          if (heard) return
          heard = true
          const updated = annotationApi.updateAnnotation(NET, UUID_B, {
            fields: { name: 'Heard' },
          })
          expect(updated.success).toBe(true)
          const added = annotationApi.addAnnotation(NET, {
            type: 'Arrow',
            canvas: 'foreground',
            fields: {
              name: 'Heard arrow',
              x: 0,
              y: 0,
              sourceAnnotation: UUID_B,
              targetNode: '900,900',
            },
          })
          expect(added.success).toBe(true)
          if (added.success) addedUuid = added.data.uuid
        },
        () => {
          replayAnnotationSnapshot(retarget.undoParams)
        },
      )
      expect(byUuid(arrowUuid)?.fields['targetNode']).toBe('100,200')
      expect(addedUuid).toBeDefined()
      const addedKey = addedUuid!.toLowerCase()

      // The rename ran after the restore put the arrow back on n1.
      const [rename, add] = stack().undoStack.slice(-2)
      expect(rename.description).toBe('Modify Annotation')
      expect(rename.undoParams[2]).toEqual({ [arrowKey]: 'n1' })
      expect(rename.redoParams[2]).toEqual({ [arrowKey]: 'n1' })
      expect(add.description).toBe('Add Annotation(s)')
      expect(add.redoParams[2]).toEqual({ [arrowKey]: 'n1', [addedKey]: 'n2' })

      // The binding the listener's arrow got is still there.
      expect(useAnnotationStore.getState().arrowNodes[NET]).toEqual({
        [arrowKey]: 'n1',
        [addedKey]: 'n2',
      })
    })
  })
})
