/**
 * Undo and redo of the Select menu's Hide Selected and Show All (#1167)
 */
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { DisplayMode } from '../../models/FilterModel/DisplayMode'
import type { FilterConfig } from '../../models/FilterModel/FilterConfig'
import { FilterPredicate, MatchType } from '../../models/FilterModel/FilterTree'
import {
  createColumnFilter,
  createCompositeFilter,
} from '../../models/FilterModel/impl/filterTreeImpl'
import type { IdType } from '../../models/IdType'
import type { Network } from '../../models/NetworkModel'
import { GraphObjectType } from '../../models/NetworkModel/GraphObjectType'
import { UndoCommandType } from '../../models/StoreModel/UndoStoreModel'
import type { Table } from '../../models/TableModel'
import ViewModelFn from '../../models/ViewModel'
import { createVisualStyle } from '../../models/VisualStyleModel/impl/visualStyleFnImpl'
import {
  EdgeVisualPropertyName,
  NodeVisualPropertyName,
} from '../../models/VisualStyleModel/VisualPropertyName'
import { VisibilityType } from '../../models/VisualStyleModel/VisualPropertyValue/VisibilityType'
import { applyWorkspaceFilter } from '../filter/applyWorkspaceFilter'
import { useFilterStore } from '../hooks/stores/FilterStore'
import { useNetworkStore } from '../hooks/stores/NetworkStore'
import { seedNetworkStyles } from '../hooks/stores/seedNetworkStyles.testing'
import { useTableStore } from '../hooks/stores/TableStore'
import { useUiStateStore } from '../hooks/stores/UiStateStore'
import { useUndoStore } from '../hooks/stores/UndoStore'
import { useViewModelStore } from '../hooks/stores/ViewModelStore'
import { useVisualStyleStore } from '../hooks/stores/VisualStyleStore'
import { useWorkspaceStore } from '../hooks/stores/WorkspaceStore'
import { useUndoStack } from '../hooks/useUndoStack'
import { hideSelected, showAll } from './selectCommands'

const NET = 'net_1'
const { NodeVisibility } = NodeVisualPropertyName
const { EdgeVisibility } = EdgeVisualPropertyName
const { None, Element } = VisibilityType

// n1 -e1-> n2 -e2-> n3, n4 isolated
const network: Network = {
  id: NET,
  nodes: [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }, { id: 'n4' }],
  edges: [
    { id: 'e1', s: 'n1', t: 'n2' },
    { id: 'e2', s: 'n2', t: 'n3' },
  ],
}

const nodeTable: Table = {
  id: NET,
  columns: [{ name: 'name', type: 'string' }],
  rows: new Map(network.nodes.map(({ id }) => [id, { name: id }])),
}

const edgeTable: Table = {
  id: NET,
  columns: [{ name: 'interaction', type: 'string' }],
  rows: new Map([
    ['e1', { interaction: 'pp' }],
    ['e2', { interaction: 'pd' }],
  ]),
}

const subnetworkConfig: FilterConfig = {
  name: NET,
  target: GraphObjectType.EDGE,
  attributeName: 'interaction',
  label: 'Interaction',
  description: '',
  widgetType: 'checkbox',
  displayMode: DisplayMode.SELECT,
  range: { values: ['pp'] },
  enabled: true,
}

const select = (nodes: IdType[], edges: IdType[]): void =>
  useViewModelStore.getState().exclusiveSelect(NET, nodes, edges)

const selection = () => {
  const [view] = useViewModelStore.getState().viewModels[NET]
  return { nodes: view.selectedNodes, edges: view.selectedEdges }
}

const bypasses = (vp: string): Record<IdType, unknown> =>
  Object.fromEntries(
    (useVisualStyleStore.getState().visualStyles[NET] as any)[vp].bypassMap,
  )
const nodes = () => bypasses(NodeVisibility)
const edges = () => bypasses(EdgeVisibility)

const stacks = () =>
  useUndoStore.getState().undoRedoStacks[NET] ?? {
    undoStack: [],
    redoStack: [],
  }

const applied = () => useFilterStore.getState().appliedWorkspaceFilters[NET]

const isModified = (): boolean =>
  useWorkspaceStore.getState().workspace.networkModified[NET] === true

const clearModified = (): void =>
  useWorkspaceStore.setState((state) => ({
    workspace: { ...state.workspace, networkModified: {} },
  }))

/** A filter that only the node with this name passes */
const createFilter = (name: string, displayMode: DisplayMode): IdType => {
  const store = useFilterStore.getState()
  const { id } = store.createWorkspaceFilter(name)
  store.setWorkspaceFilterRoot(
    id,
    createCompositeFilter(MatchType.ALL, [
      {
        ...createColumnFilter(),
        columnName: 'name',
        predicate: FilterPredicate.IS,
        criterion: name,
      },
    ]),
  )
  store.setWorkspaceFilterDisplayMode(id, displayMode)
  return id
}

const setup = () => {
  const { result } = renderHook(() => useUndoStack())
  return {
    undo: () => act(() => result.current.undoLastEdit()),
    redo: () => act(() => result.current.redoLastEdit()),
  }
}

beforeEach(() => {
  useNetworkStore.setState({ networks: new Map([[NET, network]]) })
  useTableStore.setState({ tables: { [NET]: { nodeTable, edgeTable } } })
  seedNetworkStyles({ [NET]: createVisualStyle() })
  useViewModelStore.setState({
    viewModels: { [NET]: [ViewModelFn.createViewModel(network)] },
  })
  useFilterStore.setState({
    filterConfigs: {},
    appliedWorkspaceFilters: {},
  })
  useFilterStore.getState().deleteAllWorkspaceFilters()
  useUndoStore.setState({ undoRedoStacks: {} })
  useUiStateStore.setState((state) => ({
    ui: { ...state.ui, activeNetworkView: '' },
  }))
  useWorkspaceStore.setState((state) => ({
    workspace: {
      ...state.workspace,
      currentNetworkId: NET,
      networkIds: [NET],
      networkModified: {},
    },
  }))
})

describe('undo of Hide Selected', () => {
  it('reverts nodes and edges in one step, and redo repeats it', () => {
    const { undo, redo } = setup()
    select(['n1'], ['e2'])
    act(() => void hideSelected(NET))
    expect(stacks().undoStack).toHaveLength(1)
    expect(stacks().undoStack[0].description).toBe(
      'Hide Selected Nodes and Edges',
    )
    clearModified()

    undo()
    expect(nodes()).toEqual({})
    expect(edges()).toEqual({})
    expect(isModified()).toBe(true)

    // Redo hides the same elements, whatever is selected now, and leaves
    // nothing hidden selected
    act(() => select(['n1', 'n4'], ['e1']))
    redo()
    expect(nodes()).toEqual({ n1: None })
    expect(edges()).toEqual({ e1: None, e2: None })
    expect(selection()).toEqual({ nodes: ['n4'], edges: [] })
  })

  it('keeps what was hidden before, and gives back other bypass values', () => {
    const { undo } = setup()
    const { setBypass } = useVisualStyleStore.getState()
    setBypass(NET, NodeVisibility, ['n1'], None)
    setBypass(NET, NodeVisibility, ['n2'], Element)
    select(['n1', 'n2'], [])
    act(() => void hideSelected(NET))
    expect(nodes()).toEqual({ n1: None, n2: None })

    undo()
    expect(nodes()).toEqual({ n1: None, n2: Element })
    expect(edges()).toEqual({})
  })

  it('records nothing when everything selected is already hidden', () => {
    setup()
    select(['n4'], [])
    act(() => void hideSelected(NET))
    clearModified()
    act(() => select(['n4'], []))
    act(() => void hideSelected(NET))
    expect(stacks().undoStack).toHaveLength(1)
    expect(isModified()).toBe(false)
    expect(selection().nodes).toEqual([])
  })

  it('redo also hides and deselects what was hidden before', () => {
    const { undo, redo } = setup()
    const { setBypass, deleteBypass } = useVisualStyleStore.getState()
    setBypass(NET, NodeVisibility, ['n3'], None)
    select(['n3', 'n4'], [])
    act(() => void hideSelected(NET))
    undo()
    // A filter can show n3 without an undo entry
    act(() => deleteBypass(NET, NodeVisibility, ['n3']))
    act(() => select(['n3'], []))
    redo()
    expect(nodes()).toEqual({ n3: None, n4: None })
    expect(selection().nodes).toEqual([])
  })

  it('keeps an "element" bypass a subnetwork filter wrote since', () => {
    const { undo } = setup()
    select(['n4'], [])
    act(() => void hideSelected(NET))
    act(() =>
      useVisualStyleStore
        .getState()
        .setBypass(NET, NodeVisibility, ['n4'], Element),
    )
    undo()
    expect(nodes()).toEqual({ n4: Element })
  })

  it('keeps the result of a filter applied in between', () => {
    const { undo } = setup()
    select(['n4'], [])
    act(() => void hideSelected(NET))
    // Shows n4 again and hides the others
    const id = createFilter('n4', DisplayMode.SHOW_HIDE)
    act(() => void applyWorkspaceFilter(NET, id))
    const filtered = nodes()
    expect(filtered).toEqual({ n1: None, n2: None, n3: None })
    expect(stacks().undoStack).toHaveLength(1)

    undo()
    expect(nodes()).toEqual(filtered)
  })
})

describe('undo of Show All', () => {
  it('puts the bypasses back in one step, and redo repeats it', () => {
    const { undo, redo } = setup()
    const { setBypass } = useVisualStyleStore.getState()
    setBypass(NET, NodeVisibility, ['n1'], None)
    setBypass(NET, NodeVisibility, ['n2'], Element)
    setBypass(NET, EdgeVisibility, ['e1'], None)
    act(() => void showAll(NET))
    expect(stacks().undoStack).toHaveLength(1)
    expect(stacks().undoStack[0].description).toBe('Show All')

    undo()
    expect(nodes()).toEqual({ n1: None, n2: Element })
    expect(edges()).toEqual({ e1: None })

    redo()
    expect(nodes()).toEqual({})
    expect(edges()).toEqual({})
  })

  it('records nothing when there is no bypass to remove', () => {
    setup()
    act(() => void showAll(NET))
    expect(stacks().undoStack).toHaveLength(0)
  })

  it('reports the show-mode filter as applied again; redo releases it', () => {
    const { undo, redo } = setup()
    const id = createFilter('n1', DisplayMode.SHOW_HIDE)
    applyWorkspaceFilter(NET, id)
    const record = applied()
    const hidden = nodes()
    act(() => void showAll(NET))
    expect(applied()).toBeUndefined()

    undo()
    expect(applied()).toEqual(record)
    expect(nodes()).toEqual(hidden)

    redo()
    expect(applied()).toBeUndefined()
    expect(nodes()).toEqual({})
  })

  it('does not report a filter that was deleted since', () => {
    const { undo } = setup()
    const id = createFilter('n1', DisplayMode.SHOW_HIDE)
    applyWorkspaceFilter(NET, id)
    act(() => void showAll(NET))
    act(() => useFilterStore.getState().deleteWorkspaceFilter(id))
    undo()
    expect(applied()).toBeUndefined()
    expect(nodes()).toEqual({ n2: None, n3: None, n4: None })
  })

  it('keeps the record of another filter applied since', () => {
    const { undo } = setup()
    const first = createFilter('n1', DisplayMode.SHOW_HIDE)
    const second = createFilter('n2', DisplayMode.SELECT)
    applyWorkspaceFilter(NET, first)
    act(() => void showAll(NET))
    act(() => void applyWorkspaceFilter(NET, second))
    undo()
    expect(applied()).toEqual({
      filterId: second,
      displayMode: DisplayMode.SELECT,
    })
  })

  it('changes nothing under a show-mode filter applied since', () => {
    const { undo } = setup()
    applyWorkspaceFilter(NET, createFilter('n1', DisplayMode.SHOW_HIDE))
    act(() => void showAll(NET))
    const second = createFilter('n2', DisplayMode.SHOW_HIDE)
    act(() => void applyWorkspaceFilter(NET, second))
    undo()
    expect(nodes()).toEqual({ n1: None, n3: None, n4: None })
    expect(applied()?.filterId).toBe(second)
  })

  it("switches the subnetwork's filter back on only if it was on", () => {
    const { undo } = setup()
    const enabled = () => useFilterStore.getState().filterConfigs[NET].enabled
    const { setBypass } = useVisualStyleStore.getState()
    useFilterStore.setState({ filterConfigs: { [NET]: subnetworkConfig } })
    setBypass(NET, EdgeVisibility, ['e2'], None)
    act(() => void showAll(NET))
    expect(enabled()).toBe(false)
    undo()
    expect(enabled()).toBe(true)
    expect(edges()).toEqual({ e2: None })

    act(() => useFilterStore.getState().setFilterEnabled(NET, false))
    act(() => void showAll(NET))
    undo()
    expect(enabled()).toBe(false)
  })

  it('a redo over a filter applied since undoes back to that filter', () => {
    const { undo, redo } = setup()
    useVisualStyleStore.getState().setBypass(NET, NodeVisibility, ['n1'], None)
    act(() => void showAll(NET))
    undo()
    const id = createFilter('n1', DisplayMode.SHOW_HIDE)
    act(() => void applyWorkspaceFilter(NET, id))
    redo()
    expect(nodes()).toEqual({})
    undo()
    expect(nodes()).toEqual({ n2: None, n3: None, n4: None })
    expect(applied()?.filterId).toBe(id)
  })
})

it('applying a filter adds no undo entry in either mode', () => {
  applyWorkspaceFilter(NET, createFilter('n1', DisplayMode.SHOW_HIDE))
  applyWorkspaceFilter(NET, createFilter('n2', DisplayMode.SELECT))
  expect(stacks().undoStack).toHaveLength(0)
})

it.each([
  [UndoCommandType.HIDE_ELEMENTS, [NET, 'n1', null, {}, {}]],
  [UndoCommandType.HIDE_ELEMENTS, [NET, ['n1'], [], new Map([['n1', 1]]), {}]],
  [UndoCommandType.SHOW_ALL_ELEMENTS, [NET, { n1: 'none' }, new Map(), {}]],
  ...[
    { applied: { filterId: { a: 1 }, displayMode: DisplayMode.SHOW_HIDE } },
    { applied: { filterId: 'f', displayMode: 'other' } },
    { applied: null, subnetworkFilter: 'yes' },
    { applied: 'f', subnetworkFilter: false },
  ].map((released): [UndoCommandType, unknown[]] => [
    UndoCommandType.SHOW_ALL_ELEMENTS,
    [NET, new Map([['n1', None]]), new Map(), released],
  ]),
  [UndoCommandType.SHOW_ALL_ELEMENTS, ['__proto__', new Map(), new Map(), {}]],
])('discards a malformed stored %s entry', (undoCommand, undoParams) => {
  const { undo } = setup()
  useUndoStore
    .getState()
    .setUndoStack(NET, [
      { undoCommand, description: '', undoParams, redoParams: [] },
    ])
  undo()
  expect(stacks()).toEqual({ undoStack: [], redoStack: [] })
  expect(nodes()).toEqual({})
})
