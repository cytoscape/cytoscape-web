/**
 * A node deletion that throws must leave the arrow annotations on their
 * nodes, the network's modified flag as it was, and no undo entry. Runs the
 * three node-delete paths (the `useDeleteNodes` hook, `elementApi.deleteNodes`
 * and the Delete key's `deleteSelectedElements`) against the real stores,
 * with the node delete made to throw.
 */
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { elementApi } from '../../app-api/core/elementApi'
import { arrow, shape } from '../../models/AnnotationModel/impl/testFixtures'
import { IdType } from '../../models/IdType'
import NetworkFn from '../../models/NetworkModel'
import { createNetworkSummary } from '../../models/NetworkSummaryModel/impl/networkSummaryImpl'
import TableFn from '../../models/TableModel'
import { ValueTypeName } from '../../models/TableModel/ValueTypeName'
import ViewModelFn from '../../models/ViewModel'
import { createVisualStyle } from '../../models/VisualStyleModel/impl/visualStyleFnImpl'
import { useAnnotationStore } from '../hooks/stores/AnnotationStore'
import { useNetworkStore } from '../hooks/stores/NetworkStore'
import { useNetworkSummaryStore } from '../hooks/stores/NetworkSummaryStore'
import { useTableStore } from '../hooks/stores/TableStore'
import { useUndoStore } from '../hooks/stores/UndoStore'
import { useViewModelStore } from '../hooks/stores/ViewModelStore'
import { useVisualStyleStore } from '../hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '../hooks/stores/WorkspaceStore'
import { useDeleteNodes } from '../hooks/useDeleteNodes'
import { deleteSelectedElements } from './deleteSelection'

// Keep store persistence away from IndexedDB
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

const failDelete = { on: false }

vi.mock('../../models/CyNetworkModel', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../models/CyNetworkModel')>()
  return {
    ...actual,
    deleteNodesCore: (...args: Parameters<typeof actual.deleteNodesCore>) => {
      if (failDelete.on) throw new Error('node delete failed')
      return actual.deleteNodesCore(...args)
    },
  }
})

const NET: IdType = 'arrow-delete-failure-net'

// n1 —e1— n2; the arrow ends on n2
const seed = (): void => {
  const network = NetworkFn.createNetworkFromLists(
    NET,
    [{ id: 'n1' }, { id: 'n2' }],
    [{ id: 'e1', s: 'n1', t: 'n2' }],
  )
  act(() => {
    useNetworkStore.getState().add(network)
    useTableStore
      .getState()
      .add(
        NET,
        TableFn.createTable(`${NET}-nodes`),
        TableFn.createTable(`${NET}-edges`),
      )
    useViewModelStore
      .getState()
      .add(NET, ViewModelFn.createViewModel(network, NET))
    useViewModelStore.getState().updateNodePositions(
      NET,
      new Map<IdType, [number, number]>([
        ['n1', [10, 20]],
        ['n2', [300, -400]],
      ]),
    )
    useVisualStyleStore.getState().bindNetworkStyle(NET, {
      visualStyle: createVisualStyle(),
      fromCx2: false,
    })
    useAnnotationStore.getState().remove(NET)
    useNetworkSummaryStore.getState().deleteAll()
    useNetworkSummaryStore.getState().add(
      NET,
      createNetworkSummary({
        networkId: NET,
        name: 'n',
        nodeCount: 2,
        edgeCount: 1,
        properties: [
          {
            predicateString: '__Annotations',
            value: [
              shape(),
              arrow({ targetPoint: undefined, targetNode: '300,-400' }),
            ],
            dataType: ValueTypeName.ListString,
            subNetworkId: null,
          },
        ],
      }),
    )
    useWorkspaceStore.getState().setNetworkModified(NET, false)
  })
}

const targetOf = () => {
  const { fields } = useAnnotationStore.getState().get(NET)[1]
  return { node: fields['targetNode'], point: fields['targetPoint'] }
}
const modified = () =>
  useWorkspaceStore.getState().workspace.networkModified[NET]
const undoStack = () =>
  useUndoStore.getState().undoRedoStacks[NET]?.undoStack ?? []

const expectUnchanged = (): void => {
  expect(targetOf()).toEqual({ node: '300,-400', point: undefined })
  expect(modified()).toBe(false)
  expect(undoStack()).toHaveLength(0)
  expect(
    useNetworkStore
      .getState()
      .networks.get(NET)!
      .nodes.map((n) => n.id),
  ).toEqual(['n1', 'n2'])
}

describe('a node deletion that throws', () => {
  beforeEach(() => {
    failDelete.on = false
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useNetworkStore.getState().deleteAll()
      useTableStore.getState().deleteAll()
      useViewModelStore.getState().deleteAll()
      useVisualStyleStore.getState().deleteAll()
      useWorkspaceStore.getState().setCurrentNetworkId(NET)
    })
    seed()
    failDelete.on = true
  })

  it('useDeleteNodes leaves the arrow on its node', () => {
    const { result: hook } = renderHook(() => useDeleteNodes())
    let success = true
    act(() => {
      success = hook.current.deleteNodes(NET, ['n2']).success
    })
    expect(success).toBe(false)
    expectUnchanged()
  })

  it('elementApi.deleteNodes leaves the arrow on its node', () => {
    let success = true
    act(() => {
      success = elementApi.deleteNodes(NET, ['n2']).success
    })
    expect(success).toBe(false)
    expectUnchanged()
  })

  it('deleteSelectedElements leaves the arrow on its node', () => {
    act(() => {
      useViewModelStore.getState().exclusiveSelect(NET, ['n2'], [])
    })
    expect(() => act(() => void deleteSelectedElements(NET))).toThrow(
      'node delete failed',
    )
    expectUnchanged()
  })

  // The control: with the delete succeeding, the arrow becomes a point arrow.
  it('detaches the arrow when the delete succeeds', () => {
    failDelete.on = false
    const { result: hook } = renderHook(() => useDeleteNodes())
    act(() => {
      hook.current.deleteNodes(NET, ['n2'])
    })
    expect(targetOf()).toEqual({ node: undefined, point: '300,-400' })
    expect(modified()).toBe(true)
    expect(undoStack()).toHaveLength(1)
  })
})
