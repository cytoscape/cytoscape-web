import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DisplayMode } from '../../../models/FilterModel/DisplayMode'
import {
  MatchType,
  WorkspaceFilter,
} from '../../../models/FilterModel/FilterTree'
import {
  createCompositeFilter,
  createDegreeFilter,
  createWorkspaceFilter,
} from '../../../models/FilterModel/impl/filterTreeImpl'
import { FilterNameError } from '../../../models/FilterModel/impl/workspaceFiltersImpl'
import { FilterConfig } from '../../../models/FilterModel/FilterConfig'
import { SearchState } from '../../../models/FilterModel/SearchState'
import { IdType } from '../../../models/IdType'
import { GraphObjectType } from '../../../models/NetworkModel'
import { DiscreteRange } from '../../../models/PropertyModel/DiscreteRange'
import { NumberRange } from '../../../models/PropertyModel/NumberRange'
import { ValueType } from '../../../models/TableModel'
import {
  clearFiltersFromDb,
  deleteFiltersFromDb,
  deleteNetworkFiltersFromDb,
  clearAppliedWorkspaceFiltersFromDb,
  deleteAppliedWorkspaceFiltersFromDb,
  deleteNetworkAppliedWorkspaceFiltersFromDb,
  deleteWorkspaceFilterFromDb,
  getAllWorkspaceFiltersFromDb,
  putAppliedWorkspaceFilterToDb,
  putFilterToDb,
  putWorkspaceFilterToDb,
} from '../../db'
import { useFilterStore } from './FilterStore'
import { setHydrating } from './hydrationContext'
import { flushPendingWrites } from './persistenceScheduler'

// Mock the database operations
vi.mock('../../db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../db')>()
  return {
    ...actual,
    putNetworkToDb: vi.fn().mockResolvedValue(undefined),
    deleteNetworkFromDb: vi.fn().mockResolvedValue(undefined),
    clearNetworksFromDb: vi.fn().mockResolvedValue(undefined),
    putTableToDb: vi.fn().mockResolvedValue(undefined),
    deleteTableFromDb: vi.fn().mockResolvedValue(undefined),
    clearTablesFromDb: vi.fn().mockResolvedValue(undefined),
    putViewModelToDb: vi.fn().mockResolvedValue(undefined),
    putNetworkViewToDb: vi.fn().mockResolvedValue(undefined),
    putNetworkViewsToDb: vi.fn().mockResolvedValue(undefined),
    deleteViewModelFromDb: vi.fn().mockResolvedValue(undefined),
    deleteNetworkViewsFromDb: vi.fn().mockResolvedValue(undefined),
    clearViewModelsFromDb: vi.fn().mockResolvedValue(undefined),
    clearNetworkViewsFromDb: vi.fn().mockResolvedValue(undefined),
    putTablesToDb: vi.fn().mockResolvedValue(undefined),
    getNetworkFromDb: vi.fn().mockResolvedValue(undefined),
    getTablesFromDb: vi.fn().mockResolvedValue(undefined),
    getViewModelFromDb: vi.fn().mockResolvedValue(undefined),
    putFilterToDb: vi.fn().mockResolvedValue(undefined),
    deleteFiltersFromDb: vi.fn().mockResolvedValue(undefined),
    deleteNetworkFiltersFromDb: vi.fn().mockResolvedValue(undefined),
    clearFiltersFromDb: vi.fn().mockResolvedValue(undefined),
    putWorkspaceFilterToDb: vi.fn().mockResolvedValue(undefined),
    deleteWorkspaceFilterFromDb: vi.fn().mockResolvedValue(undefined),
    putAppliedWorkspaceFilterToDb: vi.fn().mockResolvedValue(undefined),
    deleteAppliedWorkspaceFiltersFromDb: vi.fn().mockResolvedValue(undefined),
    deleteNetworkAppliedWorkspaceFiltersFromDb: vi
      .fn()
      .mockResolvedValue(undefined),
    clearAppliedWorkspaceFiltersFromDb: vi.fn().mockResolvedValue(undefined),
    getAllWorkspaceFiltersFromDb: vi.fn().mockResolvedValue([]),
  }
})

describe('useFilterStore', () => {
  describe('setSearchState', () => {
    it('should set search state', () => {
      const { result } = renderHook(() => useFilterStore())

      act(() => {
        result.current.setSearchState(SearchState.READY)
      })

      expect(result.current.search.state).toBe(SearchState.READY)
    })
  })

  describe('setQuery', () => {
    it('should set query', () => {
      const { result } = renderHook(() => useFilterStore())

      act(() => {
        result.current.setQuery('test query')
      })

      expect(result.current.search.query).toBe('test query')
    })
  })

  describe('setIndexedColumns', () => {
    it('should set indexed columns for a network and type', () => {
      const { result } = renderHook(() => useFilterStore())
      const networkId: IdType = 'network-1'

      act(() => {
        result.current.setIndexedColumns(networkId, GraphObjectType.NODE, [
          'col1',
          'col2',
        ])
      })

      expect(result.current.search.indexedColumns[networkId]?.node).toEqual([
        'col1',
        'col2',
      ])
    })

    it('should handle both node and edge columns', () => {
      const { result } = renderHook(() => useFilterStore())
      const networkId: IdType = 'network-1'

      act(() => {
        result.current.setIndexedColumns(networkId, GraphObjectType.NODE, [
          'col1',
        ])
        result.current.setIndexedColumns(networkId, GraphObjectType.EDGE, [
          'col2',
        ])
      })

      expect(result.current.search.indexedColumns[networkId]?.node).toEqual([
        'col1',
      ])
      expect(result.current.search.indexedColumns[networkId]?.edge).toEqual([
        'col2',
      ])
    })
  })

  describe('setIndex', () => {
    it('should set index for a network and type', () => {
      const { result } = renderHook(() => useFilterStore())
      const networkId: IdType = 'network-1'
      const index = { key1: ['value1'], key2: ['value2'] }

      act(() => {
        result.current.setIndex(networkId, GraphObjectType.NODE, index)
      })

      expect(result.current.getIndex(networkId, GraphObjectType.NODE)).toEqual(
        index,
      )
    })
  })

  describe('setConverter', () => {
    it('should set converter function', () => {
      const { result } = renderHook(() => useFilterStore())
      const converter = vi.fn((result: any) => result)

      act(() => {
        result.current.setConverter(converter)
      })

      expect(result.current.search.convertResults).toBe(converter)
    })
  })

  describe('setOptions', () => {
    it('should set search options', () => {
      const { result } = renderHook(() => useFilterStore())

      act(() => {
        result.current.setOptions({ exact: false, operator: 'AND' })
      })

      expect(result.current.search.options.exact).toBe(false)
      expect(result.current.search.options.operator).toBe('AND')
    })
  })

  describe('setLastSearch', () => {
    it('records the search that ran and forgets it when cleared', () => {
      const { result } = renderHook(() => useFilterStore())
      const run = {
        id: 1,
        networkId: 'network-1',
        query: 'DR1',
        options: { exact: false, operator: 'OR' as const },
        nodeIds: ['1', '2'],
      }

      act(() => {
        result.current.setLastSearch(run)
      })
      expect(result.current.search.lastSearch).toEqual(run)

      act(() => {
        result.current.setLastSearch(undefined)
      })
      expect(result.current.search.lastSearch).toBeUndefined()
    })
  })

  describe('addFilterConfig', () => {
    it('should add a filter config', () => {
      const { result } = renderHook(() => useFilterStore())
      const filter: FilterConfig = {
        name: 'filter-1',
        target: GraphObjectType.NODE,
        attributeName: 'col1',
        label: 'Filter 1',
        description: 'Test filter',
        widgetType: 'slider',
        displayMode: DisplayMode.SELECT,
        range: { min: 0, max: 100 },
      }

      act(() => {
        result.current.addFilterConfig(filter)
      })

      expect(result.current.filterConfigs['filter-1']).toEqual(filter)
    })

    it('should not add duplicate filter config', () => {
      const { result } = renderHook(() => useFilterStore())
      const filter: FilterConfig = {
        name: 'filter-1',
        target: GraphObjectType.NODE,
        attributeName: 'col1',
        label: 'Filter 1',
        description: 'Test filter',
        widgetType: 'slider',
        displayMode: DisplayMode.SELECT,
        range: { min: 0, max: 100 },
      }

      act(() => {
        result.current.addFilterConfig(filter)
        result.current.addFilterConfig(filter)
      })

      // Should only have one
      expect(Object.keys(result.current.filterConfigs)).toHaveLength(1)
    })
  })

  describe('deleteFilterConfig', () => {
    it('should delete a filter config', () => {
      const { result } = renderHook(() => useFilterStore())
      const filter: FilterConfig = {
        name: 'filter-1',
        target: GraphObjectType.NODE,
        attributeName: 'col1',
        label: 'Filter 1',
        description: 'Test filter',
        widgetType: 'slider',
        displayMode: DisplayMode.SELECT,
        range: { min: 0, max: 100 },
      }

      act(() => {
        result.current.addFilterConfig(filter)
        result.current.deleteFilterConfig('filter-1')
      })

      expect(result.current.filterConfigs['filter-1']).toBeUndefined()
    })
  })

  describe('updateFilterConfig', () => {
    it('should update a filter config', () => {
      const { result } = renderHook(() => useFilterStore())
      const filter: FilterConfig = {
        name: 'filter-1',
        target: GraphObjectType.NODE,
        attributeName: 'col1',
        label: 'Filter 1',
        description: 'Test filter',
        widgetType: 'slider',
        displayMode: DisplayMode.SELECT,
        range: { min: 0, max: 100 },
      }
      const updatedFilter: FilterConfig = {
        name: 'filter-1',
        target: GraphObjectType.NODE,
        attributeName: 'col2',
        label: 'Filter 1',
        description: 'Test filter',
        widgetType: 'slider',
        displayMode: DisplayMode.SELECT,
        range: { min: 0, max: 200 },
      }

      act(() => {
        result.current.addFilterConfig(filter)
        result.current.updateFilterConfig('filter-1', updatedFilter)
      })

      expect(result.current.filterConfigs['filter-1']).toEqual(updatedFilter)
    })
  })

  describe('updateRange', () => {
    it('should update range for a filter config', () => {
      const { result } = renderHook(() => useFilterStore())
      const filter: FilterConfig = {
        name: 'filter-1',
        target: GraphObjectType.NODE,
        attributeName: 'col1',
        label: 'Filter 1',
        description: 'Test filter',
        widgetType: 'slider',
        displayMode: DisplayMode.SELECT,
        range: { min: 0, max: 100 },
      }
      const newRange: NumberRange = { min: 10, max: 90 }

      act(() => {
        result.current.addFilterConfig(filter)
        result.current.updateRange('filter-1', newRange)
      })

      expect(result.current.filterConfigs['filter-1'].range).toEqual(newRange)
    })

    it('should handle discrete range', () => {
      const { result } = renderHook(() => useFilterStore())
      const filter: FilterConfig = {
        name: 'filter-1',
        target: GraphObjectType.NODE,
        attributeName: 'col1',
        label: 'Filter 1',
        description: 'Test filter',
        widgetType: 'checkbox',
        displayMode: DisplayMode.SELECT,
        range: { min: 0, max: 100 },
      }
      const newRange: DiscreteRange<ValueType> = {
        values: ['value1', 'value2'],
      }

      act(() => {
        result.current.addFilterConfig(filter)
        result.current.updateRange('filter-1', newRange)
      })

      expect(result.current.filterConfigs['filter-1'].range).toEqual(newRange)
    })
  })

  describe('setFilterEnabled', () => {
    it('stores the enabled flag on the filter config', () => {
      const { result } = renderHook(() => useFilterStore())
      const filter: FilterConfig = {
        name: 'filter-enabled-1',
        target: GraphObjectType.EDGE,
        attributeName: 'interaction',
        label: 'Filter',
        description: 'Test filter',
        widgetType: 'checkbox',
        displayMode: DisplayMode.SELECT,
        range: { values: ['a'] },
      }

      act(() => {
        result.current.addFilterConfig(filter)
        result.current.setFilterEnabled('filter-enabled-1', false)
      })

      expect(result.current.filterConfigs['filter-enabled-1']).toEqual({
        ...filter,
        enabled: false,
      })
    })
  })

  // #774: filter configs are restored at startup and removed with their network
  describe('filter config lifecycle', () => {
    const config = (name: string, enabled?: boolean): FilterConfig => ({
      name,
      target: GraphObjectType.EDGE,
      attributeName: 'interaction',
      label: 'Filter',
      description: 'Test filter',
      widgetType: 'checkbox',
      displayMode: DisplayMode.SELECT,
      range: { values: ['a'] },
      ...(enabled === undefined ? {} : { enabled }),
    })

    beforeEach(() => {
      useFilterStore.setState({ filterConfigs: {} })
      vi.mocked(deleteFiltersFromDb).mockClear()
      vi.mocked(deleteNetworkFiltersFromDb).mockClear()
      vi.mocked(clearFiltersFromDb).mockClear()
      vi.mocked(putFilterToDb).mockClear()
    })

    it('hydrate restores the configs owned by workspace networks', () => {
      const owned = config('net1_1', false)

      useFilterStore
        .getState()
        .hydrate([owned, config('gone_1'), config('checkboxFilter')], ['net1'])

      expect(useFilterStore.getState().filterConfigs).toEqual({
        net1_1: owned,
      })
    })

    it('hydrate deletes orphaned rows and writes nothing back', () => {
      useFilterStore
        .getState()
        .hydrate(
          [config('net1_1'), config('gone_1'), config('checkboxFilter')],
          ['net1'],
        )

      expect(putFilterToDb).not.toHaveBeenCalled()
      expect(deleteFiltersFromDb).toHaveBeenCalledTimes(1)
      expect(deleteFiltersFromDb).toHaveBeenCalledWith([
        'gone_1',
        'checkboxFilter',
      ])
    })

    it('hydrate deletes nothing when every row has an owner', () => {
      useFilterStore.getState().hydrate([config('net1_1')], ['net1'])

      expect(deleteFiltersFromDb).not.toHaveBeenCalled()
    })

    it("deleteNetworkFilterConfigs removes the network's configs from the store and the db", () => {
      useFilterStore.setState({
        filterConfigs: {
          net1_1: config('net1_1'),
          net1_2: config('net1_2'),
          net2_1: config('net2_1'),
        },
      })

      useFilterStore.getState().deleteNetworkFilterConfigs('net1')

      expect(Object.keys(useFilterStore.getState().filterConfigs)).toEqual([
        'net2_1',
      ])
      expect(deleteNetworkFiltersFromDb).toHaveBeenCalledWith('net1')
    })

    it('deleteAllFilterConfigs empties the store and the db', () => {
      useFilterStore.setState({
        filterConfigs: { net1_1: config('net1_1') },
      })

      useFilterStore.getState().deleteAllFilterConfigs()

      expect(useFilterStore.getState().filterConfigs).toEqual({})
      expect(clearFiltersFromDb).toHaveBeenCalledTimes(1)
    })
  })
  describe('workspace filters', () => {
    const putMock = vi.mocked(putWorkspaceFilterToDb)
    const deleteMock = vi.mocked(deleteWorkspaceFilterFromDb)
    const names = (): string[] =>
      Object.values(useFilterStore.getState().workspaceFilters).map(
        (filter) => filter.name,
      )

    beforeEach(async () => {
      useFilterStore.setState({ workspaceFilters: {} })
      await flushPendingWrites()
      putMock.mockClear()
      deleteMock.mockClear()
    })

    it('creates filters with free names and persists each once', async () => {
      const first = useFilterStore.getState().createWorkspaceFilter('Hubs')
      const second = useFilterStore.getState().createWorkspaceFilter('hubs')
      const third = useFilterStore.getState().createWorkspaceFilter('  ')

      expect(first).toEqual(createWorkspaceFilter(first.id, 'Hubs'))
      expect(second.name).toBe('hubs 2')
      expect(third.name).toBe('Default filter')
      expect(new Set([first.id, second.id, third.id]).size).toBe(3)

      // Writes are coalesced and land after the delay
      expect(putMock).not.toHaveBeenCalled()
      await flushPendingWrites()
      expect(putMock).toHaveBeenCalledTimes(3)
    })

    it('writes a burst of edits to one filter once, with the latest state', async () => {
      const { id } = useFilterStore.getState().createWorkspaceFilter('F')
      const degree = createCompositeFilter(MatchType.ALL, [
        createDegreeFilter(),
      ])
      useFilterStore.getState().setWorkspaceFilterRoot(id, degree)
      useFilterStore
        .getState()
        .setWorkspaceFilterDisplayMode(id, DisplayMode.SHOW_HIDE)
      await flushPendingWrites()

      expect(putMock).toHaveBeenCalledTimes(1)
      expect(putMock).toHaveBeenCalledWith({
        id,
        name: 'F',
        root: degree,
        displayMode: DisplayMode.SHOW_HIDE,
      })
    })

    it('renames a filter, and refuses a blank or taken name', async () => {
      const { id } = useFilterStore.getState().createWorkspaceFilter('A')
      useFilterStore.getState().createWorkspaceFilter('B')

      expect(useFilterStore.getState().renameWorkspaceFilter(id, 'b')).toEqual({
        success: false,
        error: FilterNameError.TAKEN,
      })
      expect(
        useFilterStore.getState().renameWorkspaceFilter(id, ' '),
      ).toMatchObject({ success: false, error: FilterNameError.EMPTY })
      expect(
        useFilterStore.getState().renameWorkspaceFilter(id, 'C'),
      ).toMatchObject({ success: true, filter: { id, name: 'C' } })
      expect(names()).toEqual(['C', 'B'])
    })

    it('copies a filter under a new id', () => {
      const original = useFilterStore.getState().createWorkspaceFilter('A')
      const copy = useFilterStore.getState().copyWorkspaceFilter(original.id)
      expect(copy).toMatchObject({ name: 'A 2', root: original.root })
      expect(copy?.id).not.toBe(original.id)
      expect(useFilterStore.getState().copyWorkspaceFilter('nope')).toBe(
        undefined,
      )
    })

    it('adds imported filters without replacing existing ones', () => {
      useFilterStore.getState().createWorkspaceFilter('Hubs')
      const added = useFilterStore
        .getState()
        .addWorkspaceFilters([{ name: 'Hubs', root: createCompositeFilter() }])
      expect(added.map((filter) => filter.name)).toEqual(['Hubs 2'])
      expect(names()).toEqual(['Hubs', 'Hubs 2'])
    })

    it('deletes a filter and drops its pending write', async () => {
      const { id } = useFilterStore.getState().createWorkspaceFilter('A')
      useFilterStore.getState().deleteWorkspaceFilter(id)
      await flushPendingWrites()

      expect(useFilterStore.getState().workspaceFilters).toEqual({})
      expect(putMock).not.toHaveBeenCalled()
      expect(deleteMock).toHaveBeenCalledWith(id)
    })

    it('ignores edits to a filter that does not exist', async () => {
      useFilterStore
        .getState()
        .setWorkspaceFilterRoot('nope', createCompositeFilter())
      useFilterStore
        .getState()
        .setWorkspaceFilterDisplayMode('constructor', DisplayMode.SHOW_HIDE)
      useFilterStore.getState().deleteWorkspaceFilter('nope')
      await flushPendingWrites()

      expect(useFilterStore.getState().workspaceFilters).toEqual({})
      expect(putMock).not.toHaveBeenCalled()
      expect(deleteMock).not.toHaveBeenCalled()
    })

    it('hydrates filters without writing them back', async () => {
      const saved: WorkspaceFilter = createWorkspaceFilter('f1', 'Saved')
      useFilterStore.getState().hydrateWorkspaceFilters([saved])
      await flushPendingWrites()

      expect(useFilterStore.getState().workspaceFilters).toEqual({ f1: saved })
      expect(putMock).not.toHaveBeenCalled()
    })

    // #1162: Save Workspace must not send a list with stored filters missing
    describe('ensureWorkspaceFilters', () => {
      const readMock = vi.mocked(getAllWorkspaceFiltersFromDb)
      const store = () => useFilterStore.getState()
      const ensure = () => store().ensureWorkspaceFilters()

      beforeEach(() => {
        readMock.mockReset().mockResolvedValue([])
        useFilterStore.setState({ workspaceFiltersLoaded: false })
      })

      it('does not read again once the filters are loaded', async () => {
        useFilterStore.getState().hydrateWorkspaceFilters([])
        expect(await ensure()).toBe(true)
        expect(readMock).not.toHaveBeenCalled()
      })

      it('says when the filters cannot be read, and tries again next time', async () => {
        const saved = createWorkspaceFilter('f1', 'Saved')
        readMock.mockResolvedValueOnce(undefined).mockResolvedValueOnce([saved])

        expect(await ensure()).toBe(false)
        expect(await ensure()).toBe(true)
        expect(useFilterStore.getState().workspaceFilters).toEqual({
          f1: saved,
        })
      })

      it('keeps what was edited since, over the stored version', async () => {
        const store = useFilterStore.getState()
        store.putWorkspaceFilter(createWorkspaceFilter('f1', 'Edited'))
        readMock.mockResolvedValue([
          createWorkspaceFilter('f1', 'Stored'),
          createWorkspaceFilter('f2', 'Other'),
        ])

        expect(await ensure()).toBe(true)
        expect(names()).toEqual(['Edited', 'Other'])
      })

      // The read can have started before the delete, and still hold the filter
      it.each([
        [
          'one is deleted',
          ['Other'],
          () => store().deleteWorkspaceFilter('f1'),
        ],
        [
          'another tab deletes one that is not here',
          ['Mine', 'Other'],
          () => {
            store().deleteWorkspaceFilter('f1')
            store().putWorkspaceFilter(createWorkspaceFilter('f0', 'Mine'))
          },
        ],
        ['all are deleted', [], () => store().deleteAllWorkspaceFilters()],
      ])(
        'does not bring back a filter when %s during the read',
        async (_label, expected, act) => {
          let finishRead = (_filters: WorkspaceFilter[]): void => {}
          readMock.mockReturnValue(
            new Promise((resolve) => (finishRead = resolve)),
          )
          if (expected[0] !== 'Mine') {
            store().putWorkspaceFilter(createWorkspaceFilter('f1', 'Deleted'))
          }

          const ensured = ensure()
          act()
          finishRead([
            createWorkspaceFilter('f1', 'Deleted'),
            createWorkspaceFilter('f2', 'Other'),
          ])

          expect(await ensured).toBe(true)
          expect(names()).toEqual(expected)
        },
      )
    })

    it('does not write changes applied from another tab', async () => {
      setHydrating(true)
      try {
        useFilterStore
          .getState()
          .putWorkspaceFilter(createWorkspaceFilter('f1', 'Peer'))
        useFilterStore.getState().deleteWorkspaceFilter('f1')
      } finally {
        setHydrating(false)
      }
      await flushPendingWrites()

      expect(putMock).not.toHaveBeenCalled()
      expect(deleteMock).not.toHaveBeenCalled()
    })

    it('survives deleting the subnetwork filter configs', () => {
      useFilterStore.getState().createWorkspaceFilter('Kept')
      useFilterStore.getState().deleteAllFilterConfigs()
      expect(names()).toEqual(['Kept'])
    })
  })
  describe('applied workspace filters', () => {
    const show = { filterId: 'f1', displayMode: DisplayMode.SHOW_HIDE }

    beforeEach(() => {
      useFilterStore.setState({ appliedWorkspaceFilters: {} })
      vi.mocked(putAppliedWorkspaceFilterToDb).mockClear()
      vi.mocked(deleteAppliedWorkspaceFiltersFromDb).mockClear()
      vi.mocked(deleteNetworkAppliedWorkspaceFiltersFromDb).mockClear()
      vi.mocked(clearAppliedWorkspaceFiltersFromDb).mockClear()
    })

    it('saves the record of each network', () => {
      useFilterStore.getState().setAppliedWorkspaceFilter('net1', show)
      expect(putAppliedWorkspaceFilterToDb).toHaveBeenCalledWith('net1', show)

      useFilterStore.getState().deleteAppliedWorkspaceFilter('net1')
      expect(deleteAppliedWorkspaceFiltersFromDb).toHaveBeenCalledWith(['net1'])
      expect(useFilterStore.getState().appliedWorkspaceFilters).toEqual({})
    })

    it('deletes the records of a network and its subnetworks', () => {
      useFilterStore.setState({
        appliedWorkspaceFilters: { net1: show, net1_7: show, net2: show },
      })
      useFilterStore.getState().deleteNetworkAppliedWorkspaceFilters('net1')

      expect(
        Object.keys(useFilterStore.getState().appliedWorkspaceFilters),
      ).toEqual(['net2'])
      expect(deleteNetworkAppliedWorkspaceFiltersFromDb).toHaveBeenCalledWith(
        'net1',
      )

      useFilterStore.getState().deleteAllAppliedWorkspaceFilters()
      expect(clearAppliedWorkspaceFiltersFromDb).toHaveBeenCalledTimes(1)
    })

    it('hydrates the records of workspace networks and deletes the rest', () => {
      useFilterStore
        .getState()
        .hydrateAppliedWorkspaceFilters(
          { net1: show, net1_7: show, gone: show },
          ['net1'],
        )

      expect(useFilterStore.getState().appliedWorkspaceFilters).toEqual({
        net1: show,
        net1_7: show,
      })
      expect(putAppliedWorkspaceFilterToDb).not.toHaveBeenCalled()
      expect(deleteAppliedWorkspaceFiltersFromDb).toHaveBeenCalledWith(['gone'])
    })

    it('does not write changes applied from another tab', () => {
      setHydrating(true)
      try {
        useFilterStore.getState().setAppliedWorkspaceFilter('net1', show)
        useFilterStore.getState().deleteAppliedWorkspaceFilter('net1')
      } finally {
        setHydrating(false)
      }
      expect(putAppliedWorkspaceFilterToDb).not.toHaveBeenCalled()
      expect(deleteAppliedWorkspaceFiltersFromDb).not.toHaveBeenCalled()
    })
  })
})
