// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { hydrateFromCrossTabChange } from '@/data/sync/crossTabHydration'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { useUiStateStore } from '@/data/hooks/stores/UiStateStore'

// Writes resolve rather than returning undefined: production code chains
// `.catch()` onto them, and a bare `vi.fn()` makes that a TypeError — a mock
// defect that reads as a production bug. Deliberately not derived from the real
// module via `importOriginal`: that loads Dexie, which costs more than the 1s
// per-test timeout allows.
vi.mock('@/data/db', () => ({
  getWorkspaceFromDb: vi.fn(),
  getUiStateFromDb: vi.fn(),
  getWorkspaceFilterFromDb: vi.fn(),
  getAppliedWorkspaceFilterFromDb: vi.fn(),
  putAppliedWorkspaceFilterToDb: vi.fn().mockResolvedValue(undefined),
  deleteAppliedWorkspaceFiltersFromDb: vi.fn().mockResolvedValue(undefined),
  putWorkspaceFilterToDb: vi.fn().mockResolvedValue(undefined),
  deleteWorkspaceFilterFromDb: vi.fn().mockResolvedValue(undefined),
  putUiStateToDb: vi.fn().mockResolvedValue(undefined),
  saveWorkspaceToDb: vi.fn().mockResolvedValue(undefined),
  putUndoRedoStackToDb: vi.fn().mockResolvedValue(undefined),
  usesLegacyStyleTable: vi.fn(() => false),
  getSharedStyleFromDb: vi.fn(),
  getStyleBindingFromDb: vi.fn(),
  putSharedStyleToDb: vi.fn().mockResolvedValue(undefined),
  deleteSharedStyleFromDb: vi.fn().mockResolvedValue(undefined),
  putStyleBindingToDb: vi.fn().mockResolvedValue(undefined),
  deleteStyleBindingFromDb: vi.fn().mockResolvedValue(undefined),
  clearSharedStylesFromDb: vi.fn().mockResolvedValue(undefined),
  getAllSharedStylesFromDb: vi.fn().mockResolvedValue([]),
  getAllStyleBindingsFromDb: vi.fn().mockResolvedValue([]),
}))

import {
  getSharedStyleFromDb,
  getStyleBindingFromDb,
  putSharedStyleToDb,
  putStyleBindingToDb,
  deleteWorkspaceFilterFromDb,
  getAppliedWorkspaceFilterFromDb,
  putAppliedWorkspaceFilterToDb,
  getWorkspaceFilterFromDb,
  getWorkspaceFromDb,
  getUiStateFromDb,
  putWorkspaceFilterToDb,
  saveWorkspaceToDb,
} from '@/data/db'
import { useFilterStore } from '@/data/hooks/stores/FilterStore'
import { useSharedStyleStore } from '@/data/hooks/stores/SharedStyleStore'
import { flushPendingWrites } from '@/data/hooks/stores/persistenceScheduler'
import { createWorkspaceFilter } from '@/models/FilterModel/impl/filterTreeImpl'
import { Panel } from '@/models/UiModel/Panel'
import VisualStyleFn, {
  FALLBACK_STYLE_ID,
  SharedStyle,
  VisualPropertyName,
} from '@/models/VisualStyleModel'
import * as VisualStyleImpl from '@/models/VisualStyleModel/impl/visualStyleImpl'
import { DEFAULT_STYLE_DEPENDENCIES } from '@/models/VisualStyleModel/impl/styleDependenciesImpl'

describe('@/data/sync/crossTabHydration', () => {
  it('preserves local currentNetworkId if still valid', async () => {
    useWorkspaceStore.setState({
      workspace: {
        ...useWorkspaceStore.getState().workspace,
        currentNetworkId: 'local-net',
        networkIds: ['local-net', 'remote-net'],
      },
    })

    vi.mocked(getWorkspaceFromDb).mockResolvedValueOnce({
      ...useWorkspaceStore.getState().workspace,
      currentNetworkId: 'remote-net', // The other tab switched to remote-net
      networkIds: ['local-net', 'remote-net'],
    } as any)

    await hydrateFromCrossTabChange([
      { type: 2, table: 'workspace', key: 'mock-ws' },
    ])

    // It should have ignored the remote-net switch and kept local-net
    expect(useWorkspaceStore.getState().workspace.currentNetworkId).toBe(
      'local-net',
    )
  })

  it('adopts remote currentNetworkId if local network was deleted', async () => {
    useWorkspaceStore.setState({
      workspace: {
        ...useWorkspaceStore.getState().workspace,
        currentNetworkId: 'deleted-net',
        networkIds: ['deleted-net', 'remote-net'],
      },
    })

    vi.mocked(getWorkspaceFromDb).mockResolvedValueOnce({
      ...useWorkspaceStore.getState().workspace,
      currentNetworkId: 'remote-net',
      networkIds: ['remote-net'], // deleted-net is gone
    } as any)

    await hydrateFromCrossTabChange([
      { type: 2, table: 'workspace', key: 'mock-ws' },
    ])

    // It should adopt the remote network since deleted-net is gone
    expect(useWorkspaceStore.getState().workspace.currentNetworkId).toBe(
      'remote-net',
    )
  })

  // Save Workspace As in another tab replaces the row (`saveWorkspaceToDb`)
  it('follows the workspace to its new id, writing nothing', async () => {
    const local = {
      ...useWorkspaceStore.getState().workspace,
      id: 'old-id',
      currentNetworkId: 'net-1',
      networkIds: ['net-1'],
    }
    useWorkspaceStore.setState({ workspace: local })
    vi.mocked(getWorkspaceFromDb).mockResolvedValueOnce({
      ...local,
      id: 'new-id',
      currentNetworkId: '',
    })
    vi.mocked(saveWorkspaceToDb).mockClear()

    await hydrateFromCrossTabChange([
      { type: 1, table: 'workspace', key: 'new-id' },
      { type: 3, table: 'workspace', key: 'old-id' },
    ])

    expect(useWorkspaceStore.getState().workspace).toMatchObject({
      id: 'new-id',
      currentNetworkId: 'net-1',
    })
    expect(saveWorkspaceToDb).not.toHaveBeenCalled()
  })

  it('does not undo a local workspace edit made during the read', async () => {
    const local = {
      ...useWorkspaceStore.getState().workspace,
      id: 'ws',
      name: 'Before',
      networkIds: ['net-1'],
    }
    useWorkspaceStore.setState({ workspace: local })
    vi.mocked(getWorkspaceFromDb)
      .mockImplementationOnce(async () => {
        useWorkspaceStore.getState().setName('Edited here')
        return { ...local, networkIds: ['net-2', 'net-1'] }
      })
      // The edit has been merged into the row by now
      .mockResolvedValueOnce({
        ...local,
        name: 'Edited here',
        networkIds: ['net-2', 'net-1'],
      })

    await hydrateFromCrossTabChange([
      { type: 2, table: 'workspace', key: 'ws' },
    ])
    expect(useWorkspaceStore.getState().workspace.name).toBe('Edited here')

    await vi.waitFor(() =>
      expect(useWorkspaceStore.getState().workspace).toMatchObject({
        name: 'Edited here',
        networkIds: ['net-2', 'net-1'],
      }),
    )
  })

  it('preserves local activeNetworkView and panels', async () => {
    // Setup local state
    useWorkspaceStore.setState({
      workspace: {
        ...useWorkspaceStore.getState().workspace,
        networkIds: ['local-net', 'remote-net'],
      },
    })
    const localUi = {
      ...useUiStateStore.getState().ui,
      activeNetworkView: 'local-net',
      panels: {
        [Panel.LEFT]: 'open',
        [Panel.RIGHT]: 'closed',
        [Panel.BOTTOM]: 'closed',
      },
      tableUi: { activeTabIndex: 1, columnUiState: {} },
      networkBrowserPanelUi: { activeTabIndex: 0 },
      networkViewUi: { activeTabIndex: 0 },
      enablePopup: false,
      showErrorDialog: true,
      errorMessage: 'Local Error',
    }
    useUiStateStore.getState().setUi(localUi as any)

    // Remote tab switched to remote-net and opened RIGHT panel and changed all tabs
    vi.mocked(getUiStateFromDb).mockResolvedValueOnce({
      ...localUi,
      activeNetworkView: 'remote-net',
      panels: {
        [Panel.LEFT]: 'open',
        [Panel.RIGHT]: 'open', // opened by remote
        [Panel.BOTTOM]: 'closed',
      },
      tableUi: {
        activeTabIndex: 2,
        columnUiState: { 'some-column': { width: 100 } },
      }, // table tab changed, column size changed
      networkBrowserPanelUi: { activeTabIndex: 1 },
      networkViewUi: { activeTabIndex: 1 },
      enablePopup: true,
      showErrorDialog: false,
      errorMessage: '',
    } as any)

    await hydrateFromCrossTabChange([
      { type: 2, table: 'uiState', key: 'mock-ws' },
    ])

    const updatedUi = useUiStateStore.getState().ui
    expect(updatedUi.activeNetworkView).toBe('local-net') // preserved
    expect(updatedUi.panels[Panel.RIGHT]).toBe('closed') // preserved
    expect(updatedUi.tableUi.activeTabIndex).toBe(1) // preserved
    expect(updatedUi.networkBrowserPanelUi.activeTabIndex).toBe(0) // preserved
    expect(updatedUi.networkViewUi.activeTabIndex).toBe(0) // preserved
    expect(updatedUi.enablePopup).toBe(false) // preserved
    expect(updatedUi.showErrorDialog).toBe(true) // preserved
    expect(updatedUi.errorMessage).toBe('Local Error') // preserved
    expect(updatedUi.tableUi.columnUiState).toEqual({
      'some-column': { width: 100 },
    }) // synced!
  })

  it('clears activeNetworkView when the local network was deleted', async () => {
    // Setup local state with a network that will be deleted
    useWorkspaceStore.setState({
      workspace: {
        ...useWorkspaceStore.getState().workspace,
        networkIds: ['remote-net'], // local-net was just deleted
      },
    })

    const localUi = {
      ...useUiStateStore.getState().ui,
      activeNetworkView: 'local-net', // this is now deleted
    }
    useUiStateStore.getState().setUi(localUi as any)

    // activeNetworkView is per-tab and no longer stored in the shared row, so
    // whatever another tab has active is irrelevant here.
    vi.mocked(getUiStateFromDb).mockResolvedValueOnce({
      ...localUi,
      activeNetworkView: 'remote-net',
    } as any)

    await hydrateFromCrossTabChange([
      { type: 2, table: 'uiState', key: 'mock-ws' },
    ])

    // Cleared rather than adopting the other tab's network: this tab resolves
    // its own next network from the URL / its sessionStorage backstop.
    expect(useUiStateStore.getState().ui.activeNetworkView).toBe('')
  })

  it('gracefully handles missing UI state fields in older databases', async () => {
    // Setup local state with full UI fields
    const localUi = {
      ...useUiStateStore.getState().ui,
      activeNetworkView: 'local-net',
      tableUi: { activeTabIndex: 1, columnUiState: {} },
      networkBrowserPanelUi: { activeTabIndex: 2 },
      networkViewUi: { activeTabIndex: 3 },
    }
    useUiStateStore.getState().setUi(localUi as any)

    // Simulate an older database schema that lacks the newer UI tabs entirely
    vi.mocked(getUiStateFromDb).mockResolvedValueOnce({
      ...localUi,
      // @ts-ignore (Simulating missing data)
      tableUi: undefined,
      // @ts-ignore
      networkBrowserPanelUi: undefined,
      // @ts-ignore
      networkViewUi: undefined,
    } as any)

    // Should not throw any errors when trying to merge
    await expect(
      hydrateFromCrossTabChange([
        { type: 2, table: 'uiState', key: 'mock-ws' },
      ]),
    ).resolves.not.toThrow()

    // Local tab indexes should be preserved
    const updatedUi = useUiStateStore.getState().ui
    expect(updatedUi.tableUi.activeTabIndex).toBe(1)
    expect(updatedUi.networkBrowserPanelUi.activeTabIndex).toBe(2)
    expect(updatedUi.networkViewUi.activeTabIndex).toBe(3)
  })

  it('applies a workspace filter another tab changed, without writing it back', async () => {
    useFilterStore.setState({ workspaceFilters: {} })
    const peer = createWorkspaceFilter('f1', 'From peer')
    vi.mocked(getWorkspaceFilterFromDb).mockResolvedValueOnce(peer)

    await hydrateFromCrossTabChange([
      { type: 2, table: 'workspaceFilters', key: 'f1' },
    ])
    await flushPendingWrites()

    expect(useFilterStore.getState().workspaceFilters).toEqual({ f1: peer })
    expect(putWorkspaceFilterToDb).not.toHaveBeenCalled()
  })

  it('removes a workspace filter another tab deleted, without writing', async () => {
    useFilterStore.setState({
      workspaceFilters: { f1: createWorkspaceFilter('f1', 'Local') },
    })

    await hydrateFromCrossTabChange([
      { type: 3, table: 'workspaceFilters', key: 'f1' },
    ])

    expect(useFilterStore.getState().workspaceFilters).toEqual({})
    expect(deleteWorkspaceFilterFromDb).not.toHaveBeenCalled()
  })

  it('applies the filter another tab applied to a network, without writing it', async () => {
    useFilterStore.setState({ appliedWorkspaceFilters: {} })
    const applied = { filterId: 'f1', displayMode: 'show_hide' as const }
    vi.mocked(getAppliedWorkspaceFilterFromDb).mockResolvedValueOnce(applied)

    await hydrateFromCrossTabChange([
      { type: 1, table: 'appliedWorkspaceFilters', key: 'net1_7' },
    ])

    expect(useFilterStore.getState().appliedWorkspaceFilters).toEqual({
      net1_7: applied,
    })
    expect(putAppliedWorkspaceFilterToDb).not.toHaveBeenCalled()
  })

  // Shared styles (#1060)
  describe('shared styles', () => {
    const peerStyle = (color: string): SharedStyle => ({
      id: 'peer-style',
      name: 'From peer',
      kind: 'workspace',
      dependencies: DEFAULT_STYLE_DEPENDENCIES,
      createdAt: 1,
      visualStyle: VisualStyleImpl.setDefault(
        VisualStyleFn.createVisualStyle(),
        VisualPropertyName.NodeBackgroundColor,
        color,
      ),
    })

    beforeEach(() => {
      useSharedStyleStore.getState().deleteAll()
      vi.mocked(getSharedStyleFromDb).mockReset()
      vi.mocked(putSharedStyleToDb).mockClear()
      vi.mocked(putStyleBindingToDb).mockClear()
    })

    it('applies a peer’s new style before the binding that names it, without writing', async () => {
      vi.mocked(getSharedStyleFromDb).mockResolvedValueOnce(
        peerStyle('#123456'),
      )
      vi.mocked(getStyleBindingFromDb).mockResolvedValueOnce({
        networkId: 'net-1',
        styleId: 'peer-style',
        bypasses: {},
      })

      // The binding arrives first in revision order; TABLE_ORDER puts the
      // style ahead of it.
      await hydrateFromCrossTabChange([
        { type: 1, table: 'cyStyleBindings', key: 'net-1' },
        { type: 1, table: 'cyStyles', key: 'peer-style' },
      ])
      await flushPendingWrites()

      const state = useSharedStyleStore.getState()
      expect(state.bindings['net-1'].styleId).toBe('peer-style')
      expect(state.visualStyles['net-1'].nodeBackgroundColor.defaultValue).toBe(
        '#123456',
      )
      expect(putSharedStyleToDb).not.toHaveBeenCalled()
      expect(putStyleBindingToDb).not.toHaveBeenCalled()
    })

    // Review on #1062: a binding that arrives a batch ahead of its style keeps
    // the style's id, so the style finds it when it lands.
    it('resolves a binding once its style arrives in a later batch', async () => {
      vi.mocked(getStyleBindingFromDb).mockResolvedValueOnce({
        networkId: 'net-4',
        styleId: 'peer-style',
        bypasses: {},
      })
      await hydrateFromCrossTabChange([
        { type: 1, table: 'cyStyleBindings', key: 'net-4' },
      ])
      expect(useSharedStyleStore.getState().bindings['net-4'].styleId).toBe(
        'peer-style',
      )

      vi.mocked(getSharedStyleFromDb).mockResolvedValueOnce(
        peerStyle('#654321'),
      )
      await hydrateFromCrossTabChange([
        { type: 1, table: 'cyStyles', key: 'peer-style' },
      ])
      expect(
        useSharedStyleStore.getState().visualStyles['net-4'].nodeBackgroundColor
          .defaultValue,
      ).toBe('#654321')
    })

    it('applies a deleted binding row as an unbind', async () => {
      useSharedStyleStore.getState().bindNetworkStyle('net-2')

      await hydrateFromCrossTabChange([
        { type: 3, table: 'cyStyleBindings', key: 'net-2' },
      ])

      expect(useSharedStyleStore.getState().bindings['net-2']).toBeUndefined()
    })

    it('ignores an updated style row that cannot be read', async () => {
      useSharedStyleStore.getState().bindNetworkStyle('net-3')
      vi.mocked(getSharedStyleFromDb).mockResolvedValueOnce(undefined)

      await hydrateFromCrossTabChange([
        { type: 2, table: 'cyStyles', key: FALLBACK_STYLE_ID },
      ])

      expect(useSharedStyleStore.getState().bindings['net-3'].styleId).toBe(
        FALLBACK_STYLE_ID,
      )
    })

    // #1070, #1071: ordinary rows, so they need no transport of their own
    it('applies a favorite and an edited built-in another tab wrote', async () => {
      vi.mocked(getSharedStyleFromDb).mockImplementation(async (id) =>
        id === FALLBACK_STYLE_ID
          ? { ...peerStyle('#123456'), id, kind: 'builtin' }
          : { ...peerStyle('#FF0000'), id, favorite: true },
      )

      await hydrateFromCrossTabChange([
        { type: 2, table: 'cyStyles', key: FALLBACK_STYLE_ID },
        { type: 2, table: 'cyStyles', key: 'fav' },
      ])

      const { styles } = useSharedStyleStore.getState()
      expect(styles.fav.favorite).toBe(true)
      expect(
        styles[FALLBACK_STYLE_ID].visualStyle.nodeBackgroundColor.defaultValue,
      ).toBe('#123456')
    })

    // Review on #1106: presets are edited in several tabs, so a peer's row is
    // often read while this tab edits the same style
    describe('when this tab edits the same style', () => {
      const minimalColor = () =>
        useSharedStyleStore.getState().styles[FALLBACK_STYLE_ID].visualStyle
          .nodeBackgroundColor.defaultValue
      const editedPreset = (color: string): SharedStyle => ({
        ...peerStyle(color),
        id: FALLBACK_STYLE_ID,
        kind: 'builtin',
      })
      const editHere = (color: string) =>
        useSharedStyleStore
          .getState()
          .setDefault('net-1', VisualPropertyName.NodeBackgroundColor, color)

      beforeEach(() => {
        useSharedStyleStore.getState().bindNetworkStyle('net-1')
      })

      it('reads the row again after an edit made during the read', async () => {
        vi.mocked(getSharedStyleFromDb)
          .mockImplementationOnce(async () => {
            editHere('#00FF00')
            return editedPreset('#FF0000')
          })
          .mockImplementation(async () => editedPreset('#00FF00'))

        await hydrateFromCrossTabChange([
          { type: 2, table: 'cyStyles', key: FALLBACK_STYLE_ID },
        ])
        expect(minimalColor()).toBe('#00FF00')

        // The second read is its own batch
        await hydrateFromCrossTabChange([])
        expect(minimalColor()).toBe('#00FF00')
        expect(getSharedStyleFromDb).toHaveBeenCalledTimes(2)
      })

      it('ignores a late reset when the style has a row again', async () => {
        editHere('#00FF00')
        vi.mocked(getSharedStyleFromDb).mockImplementation(async () =>
          editedPreset('#00FF00'),
        )

        await hydrateFromCrossTabChange([
          { type: 3, table: 'cyStyles', key: FALLBACK_STYLE_ID },
        ])

        expect(minimalColor()).toBe('#00FF00')
      })

      it('applies a reset when the style has no row', async () => {
        const original = minimalColor()
        editHere('#00FF00')
        vi.mocked(getSharedStyleFromDb).mockResolvedValue(undefined)

        await hydrateFromCrossTabChange([
          { type: 3, table: 'cyStyles', key: FALLBACK_STYLE_ID },
        ])

        expect(minimalColor()).toBe(original)
      })
    })
  })
})
