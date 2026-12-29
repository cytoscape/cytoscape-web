import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  closeDb,
  deleteDb,
  getAllSharedStylesFromDb,
  getAllStyleBindingsFromDb,
  getAllWorkspaceFiltersFromDb,
  getDb,
  getUiStateFromDb,
  getWorkspaceFromDb,
  initializeDb,
  putUndoRedoStackToDb,
  putWorkspaceToDb,
} from '@/data/db'
import { DisplayMode } from '@/models/FilterModel/DisplayMode'
import {
  FALLBACK_STYLE_ID,
  VisualPropertyName,
} from '@/models/VisualStyleModel'
import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
import {
  createWorkspace,
  DEF_WORKSPACE_NAME,
} from '@/models/WorkspaceModel/impl/workspaceImpl'
import { clearWorkspace } from './clearWorkspace'
import { useAppDataStore } from './stores/AppDataStore'
import { useFilterStore } from './stores/FilterStore'
import { flushPendingWrites } from './stores/persistenceScheduler'
import { useUiStateStore } from './stores/UiStateStore'
import { useVisualStyleStore } from './stores/VisualStyleStore'
import { useWorkspaceStore } from './stores/WorkspaceStore'

const BG = VisualPropertyName.NodeBackgroundColor
const styles = () => useVisualStyleStore.getState()
const filters = () => useFilterStore.getState()
const workspace = () => useWorkspaceStore.getState().workspace

/** Store writes are fire-and-forget; wait until the database shows them. */
const eventually = (assertion: () => Promise<void>) =>
  vi.waitFor(assertion, { timeout: 900, interval: 10 })

describe('clearWorkspace', () => {
  let plain: string
  let favorite: string

  beforeEach(async () => {
    await deleteDb()
    ;(window as any).debug = {}
    await initializeDb()
    act(() => {
      styles().deleteAll()
      useWorkspaceStore.getState().set({
        ...createWorkspace(),
        id: 'ws',
        name: 'My NDEx workspace',
        isRemote: true,
        networkIds: ['n1', 'n2'],
        currentNetworkId: 'n1',
        networkModified: { n1: true },
      })
      plain = styles().createStyle('Plain', createVisualStyle())
      favorite = styles().createStyle('Fav', createVisualStyle())
      styles().setFavorite(favorite, true)
      styles().bindNetworkStyle('n1')
      styles().setDefault('n1', BG, '#123456')
      styles().bindNetworkStyle('n2')
      styles().assignStyle('n2', favorite)
      useUiStateStore.getState().setVisualStyleOptions('n1', {
        visualEditorProperties: {
          nodeSizeLocked: true,
          arrowColorMatchesEdge: false,
          tableDisplayConfiguration: {
            nodeTable: { columnConfiguration: [] },
            edgeTable: { columnConfiguration: [] },
          },
        },
      })
      const filter = filters().createWorkspaceFilter('My filter')
      filters().setSelectedWorkspaceFilterId(filter.id)
      filters().setWorkspaceFilterAutoApply('n1', true)
      filters().setAppliedWorkspaceFilter('n1', {
        filterId: filter.id,
        displayMode: DisplayMode.SELECT,
      })
    })
    await flushPendingWrites()
  })

  afterEach(async () => {
    await flushPendingWrites()
    await closeDb()
  })

  it('removes the networks, their bindings and their style options', async () => {
    act(() => clearWorkspace())

    expect(workspace().networkIds).toEqual([])
    expect(workspace().currentNetworkId).toBe('')
    expect(workspace().networkModified).toEqual({})
    expect(styles().bindings).toEqual({})
    expect(styles().visualStyles).toEqual({})
    expect(useUiStateStore.getState().ui.visualStyleOptions).toEqual({})

    await flushPendingWrites()
    await eventually(async () => {
      expect(await getAllStyleBindingsFromDb()).toEqual([])
      expect((await getUiStateFromDb())?.visualStyleOptions).toEqual({})
    })
  })

  it('removes the styles and resets the edited presets, but keeps favorites', async () => {
    act(() => clearWorkspace())

    expect(styles().styles[plain]).toBeUndefined()
    expect(styles().styles[favorite]?.name).toBe('Fav')
    expect(
      styles().styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue,
    ).not.toBe('#123456')

    // Like a favorite kept by Open Workspace: it came from another workspace
    expect(styles().styles[favorite].carriedOver).toBe(true)
    await eventually(async () => {
      const stored = await getAllSharedStylesFromDb()
      expect(stored.map(({ id }) => id)).toEqual([favorite])
      expect(stored[0]).toMatchObject({ favorite: true, carriedOver: true })
    })
  })

  it('removes the filters, one with a pending write included', async () => {
    act(() => {
      filters().createWorkspaceFilter('Just added')
      clearWorkspace()
    })

    expect(filters().workspaceFilters).toEqual({})
    expect(filters().appliedWorkspaceFilters).toEqual({})
    expect(filters().selectedWorkspaceFilterId).toBeUndefined()
    expect(filters().workspaceFilterAutoApply).toEqual({})

    await flushPendingWrites()
    await eventually(async () => {
      expect(await getAllWorkspaceFiltersFromDb()).toEqual([])
      expect(await (await getDb()).appliedWorkspaceFilters.count()).toBe(0)
    })
  })

  // Otherwise the next Save Workspace would overwrite the NDEx workspace with
  // whatever the user builds next
  it('leaves an untitled local workspace, no longer tied to NDEx', async () => {
    act(() => clearWorkspace())

    expect(workspace()).toMatchObject({
      id: 'ws',
      name: DEF_WORKSPACE_NAME,
      isRemote: false,
    })
    await eventually(async () => {
      expect(await getWorkspaceFromDb('ws')).toMatchObject({
        name: DEF_WORKSPACE_NAME,
        isRemote: false,
        networkIds: [],
      })
    })
  })

  // Earlier versions left the row of the old id after Save Workspace As, which
  // the next start could open with its networks
  it('removes the rows of earlier workspaces', async () => {
    await putWorkspaceToDb({
      ...createWorkspace(),
      id: 'a-older',
      networkIds: ['n1'],
    })

    act(() => clearWorkspace())

    await eventually(async () => {
      expect((await getWorkspaceFromDb()).id).toBe('ws')
      expect(await (await getDb()).workspace.count()).toBe(1)
    })
  })

  // Review on #1151: networks load on demand, so after a reload most stacks
  // are only in the database
  it('removes the undo history of networks not loaded in this tab', async () => {
    await putUndoRedoStackToDb('n2', { undoStack: [], redoStack: [] })

    act(() => clearWorkspace())

    await eventually(async () => {
      expect(await (await getDb()).undoStacks.count()).toBe(0)
    })
  })

  it('keeps data of installed apps that is not tied to a network', () => {
    act(() => {
      useAppDataStore.getState().set('n1', 'app', 'perNetwork', 1)
      useAppDataStore.getState().set('', 'app', 'global', 2)
    })
    act(() => clearWorkspace())
    const kept = JSON.stringify(useAppDataStore.getState().appData)
    expect(kept).toContain('global')
    expect(kept).not.toContain('perNetwork')
  })

  it('does nothing harmful on an empty workspace', () => {
    act(() => clearWorkspace())
    expect(() => act(() => clearWorkspace())).not.toThrow()
    expect(workspace().id).toBe('ws')
    expect(styles().styles[favorite]).toBeDefined()
  })
})
