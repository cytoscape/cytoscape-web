import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest'

import { AppStatus } from '../../models/AppModel/AppStatus'
import { getAllWorkspaceFiltersFromDb, getWorkspaceFromDb } from '../db'
import { createNdexWorkspace, updateNdexWorkspace } from '../external-api/ndex'
import { createVisualStyle } from '../../models/VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '../../models/VisualStyleModel/impl/visualStyleImpl'
import { DisplayMode } from '../../models/FilterModel/DisplayMode'
import { MatchType } from '../../models/FilterModel/FilterTree'
import { MAX_FILTER_CONDITIONS } from '../../models/FilterModel/impl/cyFilterJson'
import {
  createCompositeFilter,
  createDegreeFilter,
} from '../../models/FilterModel/impl/filterTreeImpl'
import { useAppStore } from './stores/AppStore'
import { useFilterStore } from './stores/FilterStore'
import { useMessageStore } from './stores/MessageStore'
import { useNetworkSummaryStore } from './stores/NetworkSummaryStore'
import { useVisualStyleStore } from './stores/VisualStyleStore'
import { useWorkspaceStore } from './stores/WorkspaceStore'
import { useSaveWorkspace } from './useSaveWorkspaceToNDEx'

vi.mock('../db', async (importOriginal) => ({
  ...((await importOriginal()) as typeof import('../db')),
  getWorkspaceFromDb: vi.fn(),
  getAllWorkspaceFiltersFromDb: vi.fn(),
}))

vi.mock('../external-api/ndex', async (importOriginal) => ({
  ...((await importOriginal()) as typeof import('../external-api/ndex')),
  createNdexWorkspace: vi.fn(),
  updateNdexWorkspace: vi.fn(),
}))

const { mockLoad, mockSaveNetwork } = vi.hoisted(() => ({
  mockLoad: vi.fn(),
  mockSaveNetwork: vi.fn(),
}))
vi.mock('./useLoadCyNetwork', () => ({ useLoadCyNetwork: () => mockLoad }))
vi.mock('./useSaveCyNetworkToNDEx', () => ({
  useSaveCyNetworkToNDEx: () => mockSaveNetwork,
}))
vi.mock('./useSaveCyNetworkCopyToNDEx', () => ({
  useSaveCyNetworkCopyToNDEx: () => vi.fn(),
}))

const mockGetWorkspace = getWorkspaceFromDb as Mock
const mockGetFilters = getAllWorkspaceFiltersFromDb as Mock
const mockCreate = createNdexWorkspace as Mock
const mockUpdate = updateNdexWorkspace as Mock

const { hydrate } = useVisualStyleStore.getState()

/** Run a save of an empty workspace and return the options sent to NDEx. */
const save = async (isUpdate: boolean): Promise<unknown> => {
  const { result } = renderHook(() => useSaveWorkspace())
  await act(async () => {
    await result.current(
      'token',
      [],
      {},
      new Map(),
      {},
      {},
      {},
      {},
      {},
      {},
      isUpdate,
      'My workspace',
      'ws-1',
    )
  })
  const calls = isUpdate ? mockUpdate.mock.calls : mockCreate.mock.calls
  // createNdexWorkspace(data, token); updateNdexWorkspace(id, data, token)
  const data = calls[0][isUpdate ? 1 : 0] as { options: unknown }
  return data.options
}

describe('useSaveWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGetWorkspace.mockResolvedValue({
      id: 'ws-1',
      name: 'My workspace',
      currentNetworkId: 'net-1',
      networkIds: [],
      networkModified: {},
      creationTime: new Date(),
      localModificationTime: new Date(),
    })
    mockGetFilters.mockResolvedValue([])
    useFilterStore.setState({
      workspaceFilters: {},
      workspaceFiltersLoaded: true,
    })
    mockCreate.mockResolvedValue({ uuid: 'ndex-ws-1' })
    mockUpdate.mockResolvedValue(undefined)
    act(() => {
      useVisualStyleStore.getState().deleteAll()
      useVisualStyleStore.setState({ initialized: true, hydrate })
    })
    // Apps installed in this browser, which must not travel with the
    // workspace (#1026).
    useAppStore.setState({
      installedClientApps: {
        hello: {
          type: 'client',
          id: 'hello',
          entry: {
            id: 'hello',
            url: 'https://apps.cytoscape.org/web/hello/1.0.0/remoteEntry.js',
            author: 'Test',
          },
          status: AppStatus.Active,
          source: 'appstore',
          installedAt: '2026-12-01T00:00:00.000Z',
        },
      },
      serviceApps: {
        'https://service.example.org/v1': {
          url: 'https://service.example.org/v1',
          name: 'Service',
          version: '1.0.0',
          cyWebActions: [],
          cyWebMenuItem: { root: 'Apps', path: [] },
          author: null,
          citation: null,
          parameters: [],
        },
      },
    })
  })

  const noStyles = { version: 1, styles: [], bindings: [] }
  const noFilters = { version: 1, filters: [] }

  it('saves a new workspace with no app lists in its options', async () => {
    expect(await save(false)).toEqual({
      currentNetwork: 'net-1',
      visualStyles: noStyles,
      filters: noFilters,
    })
  })

  it('overwrites a workspace with no app lists in its options', async () => {
    expect(await save(true)).toEqual({
      currentNetwork: 'net-1',
      visualStyles: noStyles,
      filters: noFilters,
    })
  })

  // #1162
  describe('filters', () => {
    const filters = () => useFilterStore.getState()
    const savedNames = async (): Promise<string[]> => {
      const options = (await save(true)) as any
      return options.filters.filters.map((row: any) => row.filter.name)
    }

    it('sends every filter, with the last edits', async () => {
      const { id } = filters().createWorkspaceFilter('Hubs')
      filters().createWorkspaceFilter('Kinases')
      // Not in the database yet: filter writes are delayed
      filters().renameWorkspaceFilter(id, 'Big hubs')
      filters().setWorkspaceFilterDisplayMode(id, DisplayMode.SHOW_HIDE)

      const options = (await save(true)) as any

      expect(options.filters).toMatchObject({
        version: 1,
        filters: [
          { id, displayMode: 'show_hide', filter: { name: 'Big hubs' } },
          { displayMode: 'select', filter: { name: 'Kinases' } },
        ],
      })
    })

    it('does not send which filter was applied to each network', async () => {
      const { id } = filters().createWorkspaceFilter('Hubs')
      filters().setAppliedWorkspaceFilter('net-1', {
        filterId: id,
        displayMode: DisplayMode.SELECT,
      })

      const options = (await save(true)) as any

      expect(Object.keys(options).sort()).toEqual([
        'currentNetwork',
        'filters',
        'visualStyles',
      ])
    })

    // An empty list would delete the filters saved on NDEx
    it('saves nothing when the stored filters cannot be read', async () => {
      useFilterStore.setState({ workspaceFiltersLoaded: false })
      mockGetFilters.mockResolvedValue(undefined)

      await expect(save(true)).rejects.toThrow(/filters/)

      expect(mockUpdate).not.toHaveBeenCalled()
    })

    it('reads the filters again when startup could not', async () => {
      const stored = filters().createWorkspaceFilter('Stored')
      useFilterStore.setState({
        workspaceFilters: {},
        workspaceFiltersLoaded: false,
      })
      mockGetFilters.mockResolvedValue([stored])

      expect(await savedNames()).toEqual(['Stored'])
    })

    // Opening skips what is over the limit, and the next save would drop it
    it('saves nothing when the filters hold more conditions than can be opened', async () => {
      const half = Array.from({ length: MAX_FILTER_CONDITIONS / 2 }, () =>
        createDegreeFilter(),
      )
      for (const name of ['One', 'Two']) {
        const { id } = filters().createWorkspaceFilter(name)
        filters().setWorkspaceFilterRoot(
          id,
          createCompositeFilter(MatchType.ANY, half),
        )
      }

      await expect(save(true)).rejects.toThrow(/10,000 conditions/)

      // Read once the networks are saved: this stops before that
      expect(mockGetWorkspace).not.toHaveBeenCalled()
      expect(mockUpdate).not.toHaveBeenCalled()
    })
  })

  // #1072
  describe('styles', () => {
    const styles = () => useVisualStyleStore.getState()

    it('sends the styles and which network uses which', async () => {
      mockGetWorkspace.mockResolvedValue({
        id: 'ws-1',
        currentNetworkId: 'a',
        networkIds: ['a', 'b'],
      })
      let shared = ''
      let unused = ''
      act(() => {
        shared = styles().createStyle('Shared', createVisualStyle())
        unused = styles().createStyle('Unused', createVisualStyle())
        for (const id of ['a', 'b', 'not-in-workspace']) {
          styles().bindNetworkStyle(id)
          styles().assignStyle(id, shared)
        }
      })

      // Known for one of them only
      useNetworkSummaryStore.setState({
        summaries: { a: { modificationTime: new Date(1234) } as any },
      })

      const { visualStyles } = (await save(true)) as any

      expect(visualStyles.styles.map((s: any) => s.id)).toEqual([
        shared,
        unused,
      ])
      expect(visualStyles.bindings).toEqual([
        { networkId: 'a', styleId: shared, networkModified: 1234 },
        { networkId: 'b', styleId: shared },
      ])
    })

    // An empty list would overwrite the styles saved on NDEx
    it('saves nothing when the stored styles cannot be read', async () => {
      useVisualStyleStore.setState({
        initialized: false,
        hydrate: async () => {},
      })

      await expect(save(true)).rejects.toThrow(/styles/)

      expect(mockUpdate).not.toHaveBeenCalled()
    })

    // Changed on NDEx after the version the opened workspace had: saving again
    // before that is dealt with must not hide it from the next opening
    it('records the version of a network its style was opened with', async () => {
      mockGetWorkspace.mockResolvedValue({
        id: 'ws-1',
        currentNetworkId: 'a',
        networkIds: ['a', 'b'],
      })
      act(() => {
        const shared = styles().createStyle('Shared', createVisualStyle())
        styles().bindPending('a', shared, 1000)
        styles().bindPending('b', shared, 1000)
        styles().resolvePendingBinding('b', {})
      })
      const modificationTime = new Date(2000)
      useNetworkSummaryStore.setState({
        summaries: {
          a: { modificationTime } as any,
          b: { modificationTime } as any,
        },
      })

      const { visualStyles } = (await save(true)) as any

      expect(visualStyles.bindings.map((b: any) => b.networkModified)).toEqual([
        1000, 1000,
      ])
    })

    // Editing a shared style marks every network on it modified, unopened ones
    // included, whose bypasses are only in their CX2. They stay there: the
    // network can change on NDEx before it is opened here.
    it.each([
      ['modified', true],
      ['not modified', false],
    ])(
      'keeps the bypasses of an unopened network that is %s',
      async (_label, modified) => {
        act(() => {
          const shared = styles().createStyle('Shared', createVisualStyle())
          styles().bindNetworkStyle('a')
          styles().assignStyle('a', shared)
          styles().bindPending('net-2', shared)
          styles().setDefault('a', 'nodeBackgroundColor', '#ABCDEF')
        })
        mockLoad.mockResolvedValue({
          network: { id: 'net-2', nodes: [], edges: [] },
          nodeTable: { rows: new Map() },
          edgeTable: { rows: new Map() },
          visualStyle: VisualStyleImpl.setBypass(
            createVisualStyle(),
            'nodeBackgroundColor',
            ['n1'],
            '#00FF00',
          ),
          networkViews: [{ id: 'net-2' }],
          visualStyleOptions: {},
        })

        const { result } = renderHook(() => useSaveWorkspace())
        await act(async () => {
          await result.current(
            'token',
            ['net-2'],
            { 'net-2': modified },
            new Map(),
            {},
            { 'net-2': { isNdex: true, name: 'Two' } as any },
            {},
            {},
            {},
            {},
            true,
            'My workspace',
            'ws-1',
          )
        })

        expect(styles().bindings['net-2']).toMatchObject({
          bypasses: {},
          pending: true,
        })
        expect(mockSaveNetwork).toHaveBeenCalledTimes(modified ? 1 : 0)
        if (!modified) return
        const saved = mockSaveNetwork.mock.calls[0][3].nodeBackgroundColor
        expect(saved.defaultValue).toBe('#ABCDEF')
        expect(saved.bypassMap.get('n1')).toBe('#00FF00')
      },
    )
  })

  // #1060: a network not in memory is read back for the save, and that copy
  // of its style can predate an edit of its shared style made through
  // another network. The style saved is the effective one.
  it('saves a network not in memory with its effective style', async () => {
    const edited = VisualStyleImpl.setDefault(
      createVisualStyle(),
      'nodeBackgroundColor',
      '#ABCDEF',
    )
    act(() => {
      useVisualStyleStore.getState().deleteAll()
      useVisualStyleStore.getState().bindNetworkStyle('net-2', {
        visualStyle: edited,
        fromCx2: false,
      })
    })
    const stale = createVisualStyle()
    mockLoad.mockResolvedValue({
      network: { id: 'net-2', nodes: [], edges: [] },
      nodeTable: { rows: new Map() },
      edgeTable: { rows: new Map() },
      visualStyle: stale,
      networkViews: [{ id: 'net-2' }],
      visualStyleOptions: {},
    })
    mockSaveNetwork.mockResolvedValue(undefined)

    const { result } = renderHook(() => useSaveWorkspace())
    await act(async () => {
      await result.current(
        'token',
        ['net-2'],
        { 'net-2': true },
        new Map(),
        {},
        { 'net-2': { externalId: 'net-2', isNdex: true, name: 'Two' } as any },
        {},
        {},
        {},
        {},
        false,
        'My workspace',
        'ws-1',
      )
    })

    expect(mockLoad).toHaveBeenCalledWith('net-2', 'token')
    const savedStyle = mockSaveNetwork.mock.calls[0][3]
    expect(savedStyle.nodeBackgroundColor.defaultValue).toBe('#ABCDEF')
  })

  // #541: one failed workspace save showed two error banners, one from
  // saveWorkspace and one from its caller. Callers word the message for their
  // action, so saveWorkspace reports a failure only by rejecting.
  it.each([
    ['creating', false],
    ['updating', true],
  ])(
    'rejects without its own error banner when %s the workspace fails',
    async (_action, isUpdate) => {
      const ndexCall = isUpdate ? mockUpdate : mockCreate
      ndexCall.mockRejectedValue(new Error('NDEx is down'))
      useMessageStore.getState().resetMessages()

      await expect(save(isUpdate)).rejects.toThrow('NDEx is down')

      expect(useMessageStore.getState().messages).toHaveLength(0)
    },
  )

  it('does not store a missing workspace id from NDEx', async () => {
    mockCreate.mockResolvedValue({ uuid: '' })
    const before = useWorkspaceStore.getState().workspace

    await expect(save(false)).rejects.toThrow(
      'NDEx did not return a valid workspace id',
    )

    const after = useWorkspaceStore.getState().workspace
    expect(after.id).toBe(before.id)
    expect(after.isRemote).toBe(before.isRemote)
  })

  it('stores the new workspace id and reports success', async () => {
    useMessageStore.getState().resetMessages()

    await save(false)

    expect(useWorkspaceStore.getState().workspace.id).toBe('ndex-ws-1')
    const messages = useMessageStore.getState().messages
    expect(messages).toHaveLength(1)
    expect(messages[0].message).toBe('Saved workspace to NDEx successfully.')
  })
})
