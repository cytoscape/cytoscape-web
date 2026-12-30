import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppStatus } from '../../models/AppModel/AppStatus'
import {
  InstalledClientApp,
  InstalledServiceApp,
} from '../../models/AppModel/InstalledApp'
import {
  deleteDb,
  getAllAppliedWorkspaceFiltersFromDb,
  getAllSharedStylesFromDb,
  getAllStyleBindingsFromDb,
  getAllWorkspaceFiltersFromDb,
  getSharedStyleFromDb,
  getWorkspaceFromDb,
  initializeDb,
  putAppliedWorkspaceFilterToDb,
  putSharedStyleToDb,
  putWorkspaceFilterToDb,
  putWorkspaceToDb,
} from '../db'
import * as dbModule from '../db'
import { DisplayMode } from '../../models/FilterModel/DisplayMode'
import {
  MatchType,
  type WorkspaceFilter,
} from '../../models/FilterModel/FilterTree'
import {
  createCompositeFilter,
  createDegreeFilter,
  createWorkspaceFilter,
} from '../../models/FilterModel/impl/filterTreeImpl'
import { createWorkspace } from '../../models/WorkspaceModel/impl/workspaceImpl'
import {
  deleteProfileDb,
  getProfileSetting,
  MANIFEST_SOURCE_SETTING,
  putInstalledApps,
  putProfileSetting,
  readInstalledApps,
} from '../db/profileDb'

// The cross-tab reset handshake sleeps PEER_CLOSE_GRACE_MS (300ms) waiting for
// peer tabs that do not exist under jsdom; that alone made this the slowest
// unit test file. The handshake has its own coverage in lifecycle.test.ts.
vi.mock('../db/lifecycle', () => ({
  announceDatabaseReset: vi.fn(async () => () => {}),
}))

// The boot copy of installed apps; each test says whether it failed.
const { mockMoveFailed, mockMoveApps } = vi.hoisted(() => ({
  mockMoveFailed: vi.fn(() => false),
  mockMoveApps: vi.fn(async () => 'moved'),
}))
vi.mock('../db/moveAppsToProfileDb', () => ({
  appsMoveFailedAtBoot: mockMoveFailed,
  moveAppsBeforeUpgrade: mockMoveApps,
}))

const { mockFetchSummaries } = vi.hoisted(() => ({
  mockFetchSummaries: vi.fn(),
}))
vi.mock('../external-api/ndex', () => ({
  fetchNdexSummaries: mockFetchSummaries,
}))

import {
  FALLBACK_STYLE_ID,
  SharedStyle,
  VisualPropertyName,
} from '../../models/VisualStyleModel'
import { getBuiltinStyle } from '../../models/VisualStyleModel/impl/sharedStyleImpl'
import * as VisualStyleImpl from '../../models/VisualStyleModel/impl/visualStyleImpl'
import * as profileDb from '../db/profileDb'
import { buildWorkspaceFilters } from '../workspaceFilters/workspaceFiltersDocument'
import { buildWorkspaceStyles } from '../workspaceStyles/workspaceStylesDocument'
import {
  NETWORK_TIMES_TIMEOUT_MS,
  RemoteWorkspace,
  useLoadWorkspace,
} from './useLoadWorkspace'
import { DEFAULT_STYLE_DEPENDENCIES } from '@/models/VisualStyleModel/impl/styleDependenciesImpl'

const setupFreshDb = async () => {
  await deleteDb()
  await initializeDb()
}

const clientApp = (id: string, status: AppStatus): InstalledClientApp => ({
  type: 'client',
  id,
  entry: {
    id,
    url: `https://apps.cytoscape.org/web/${id}/1.0.0/remoteEntry.js`,
    author: 'Test',
    name: `App ${id}`,
    version: '1.0.0',
  },
  status,
  source: 'appstore',
  installedAt: '2026-06-01T00:00:00.000Z',
})

const serviceApp = (url: string): InstalledServiceApp => ({
  type: 'service',
  id: url,
  metadata: {
    name: `Service ${url}`,
    version: '1.0.0',
    author: 'Test Author',
    citation: null,
    cyWebActions: [],
    cyWebMenuItem: { root: 'Apps', path: [] },
    parameters: [],
  },
  source: 'appstore',
  installedAt: '2026-06-01T00:00:00.000Z',
})

/**
 * A workspace as NDEx returns it. `options` is untyped JSON: a workspace
 * saved before #1026 also carries `activeApps`, `serviceApps` and
 * `installedApps`, which `RemoteWorkspace` no longer names.
 */
const remoteWorkspace = (
  workspaceId: string,
  options: Record<string, unknown> = { currentNetwork: 'network-1' },
): RemoteWorkspace => ({
  workspaceId,
  name: `Workspace ${workspaceId}`,
  networkIDs: ['network-1', 'network-2'],
  modificationTime: new Date(),
  creationTime: new Date(),
  options: options as RemoteWorkspace['options'],
})

/** The installed apps, in a stable order for comparison. */
const installedNow = async () =>
  (await readInstalledApps()).sort((a, b) =>
    `${a.type}${a.id}`.localeCompare(`${b.type}${b.id}`),
  )

describe('useLoadWorkspace', () => {
  const fetchSpy = vi.fn()

  beforeEach(async () => {
    await setupFreshDb()
    await deleteProfileDb()
    vi.stubGlobal('fetch', fetchSpy)
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    fetchSpy.mockReset()
    await deleteProfileDb()
  })

  it('clears the database and writes the workspace', async () => {
    const loadWorkspace = useLoadWorkspace()

    await loadWorkspace(remoteWorkspace('workspace-1'))

    const savedWorkspace = await getWorkspaceFromDb('workspace-1')
    expect(savedWorkspace.id).toBe('workspace-1')
    expect(savedWorkspace.name).toBe('Workspace workspace-1')
    expect(savedWorkspace.isRemote).toBe(true)
    expect(savedWorkspace.networkIds).toEqual(['network-1', 'network-2'])
    expect(savedWorkspace.currentNetworkId).toBe('network-1')
  })

  it('handles a workspace with no options', async () => {
    const loadWorkspace = useLoadWorkspace()
    const workspace: RemoteWorkspace = {
      workspaceId: 'workspace-1',
      name: 'Workspace 1',
      networkIDs: [],
      modificationTime: new Date(),
      creationTime: new Date(),
    }

    await loadWorkspace(workspace)

    const savedWorkspace = await getWorkspaceFromDb('workspace-1')
    expect(savedWorkspace.currentNetworkId).toBe('')
  })

  // #705, #1070: favorites belong to the user, not to the workspace. Changes to
  // presets do not (#1072).
  describe('styles of the current workspace', () => {
    const minimal = getBuiltinStyle(FALLBACK_STYLE_ID)!
    const visualStyle = VisualStyleImpl.setDefault(
      minimal.visualStyle,
      VisualPropertyName.NodeBackgroundColor,
      '#123456',
    )
    const plain: SharedStyle = {
      id: 'plain',
      name: 'Plain',
      kind: 'workspace',
      dependencies: DEFAULT_STYLE_DEPENDENCIES,
      visualStyle,
      createdAt: 1,
    }

    beforeEach(async () => {
      await putWorkspaceToDb({ ...createWorkspace(), id: 'current-ws' })
      await putSharedStyleToDb({ ...minimal, visualStyle })
      await putSharedStyleToDb(plain)
      await putSharedStyleToDb({ ...plain, id: 'fav', favorite: true })
    })

    // A workspace saved before #1072 has no styles, and resets the presets too
    it('keeps the favorites, drops the others and resets the presets', async () => {
      await useLoadWorkspace()(remoteWorkspace('workspace-1'))

      const ids = (await getAllSharedStylesFromDb()).map((s) => s.id).sort()
      expect(ids).toEqual(['fav'])
      expect((await getWorkspaceFromDb('workspace-1')).id).toBe('workspace-1')
    })

    it('loads nothing, deleting nothing, when the favorites cannot be saved first', async () => {
      const save = vi
        .spyOn(profileDb, 'saveKeptStyles')
        .mockRejectedValue(new Error('full'))

      await expect(
        useLoadWorkspace()(remoteWorkspace('workspace-1')),
      ).rejects.toThrow(/favorite styles/)

      save.mockRestore()
      expect(await getAllSharedStylesFromDb()).toHaveLength(3)
      expect((await getWorkspaceFromDb('current-ws')).id).toBe('current-ws')
    })
  })

  // #1072
  describe('styles saved in the workspace', () => {
    const BG = VisualPropertyName.NodeBackgroundColor
    const minimal = getBuiltinStyle(FALLBACK_STYLE_ID)!
    const colored = (color: string) =>
      VisualStyleImpl.setDefault(minimal.visualStyle, BG, color)
    const style = (
      id: string,
      extra: Partial<SharedStyle> = {},
    ): SharedStyle => ({
      id,
      name: id,
      kind: 'workspace',
      dependencies: DEFAULT_STYLE_DEPENDENCIES,
      visualStyle: colored('#111111'),
      createdAt: 1,
      ...extra,
    })
    const saved = (
      styles: SharedStyle[],
      styleIds: Record<string, string>,
      networkModified?: number,
    ): RemoteWorkspace => ({
      ...remoteWorkspace('workspace-1', {
        currentNetwork: 'network-1',
        visualStyles: JSON.parse(
          JSON.stringify(
            buildWorkspaceStyles(
              {
                styles: Object.fromEntries(styles.map((s) => [s.id, s])),
                bindings: Object.fromEntries(
                  Object.entries(styleIds).map(([networkId, styleId]) => [
                    networkId,
                    { networkId, styleId, bypasses: {} },
                  ]),
                ),
              },
              ['network-1', 'network-2'],
              () => networkModified,
            ),
          ),
        ),
      }),
      // As NDEx sends it, whatever the type says
      modificationTime: 2000 as unknown as Date,
    })
    const summary = (externalId: string, time: number) => ({
      externalId,
      modificationTime: new Date(time),
    })
    const bindings = async () =>
      Object.fromEntries(
        (await getAllStyleBindingsFromDb()).map((b) => [
          b.networkId,
          [b.styleId, b.pending],
        ]),
      )

    beforeEach(() => {
      mockFetchSummaries.mockReset()
      mockFetchSummaries.mockResolvedValue([])
    })

    it('are written with the workspace', async () => {
      await useLoadWorkspace()(
        saved([style('s'), style('unused')], {
          'network-1': 's',
          'network-2': 's',
        }),
        'token',
      )

      const ids = (await getAllSharedStylesFromDb()).map((s) => s.id).sort()
      expect(ids).toEqual(['s', 'unused'])
      expect(await bindings()).toEqual({
        'network-1': ['s', true],
        'network-2': ['s', true],
      })
      expect(mockFetchSummaries).toHaveBeenCalledWith(
        ['network-1', 'network-2'],
        'token',
      )
    })

    it('leave a network modified after the workspace to its own style', async () => {
      mockFetchSummaries.mockResolvedValue([
        summary('network-1', 2001),
        summary('network-2', 2000),
      ])

      await useLoadWorkspace()(
        saved([style('s')], { 'network-1': 's', 'network-2': 's' }),
      )

      expect(Object.keys(await bindings())).toEqual(['network-2'])
    })

    // Changed in Desktop while this workspace was open, then the workspace saved:
    // the workspace is the newer of the two, but never saw that change
    it('leave a network modified since the workspace last saw it to its own style', async () => {
      mockFetchSummaries.mockResolvedValue([
        summary('network-1', 1500),
        summary('network-2', 1000),
      ])

      await useLoadWorkspace()(
        saved([style('s')], { 'network-1': 's', 'network-2': 's' }, 1000),
      )

      expect(Object.keys(await bindings())).toEqual(['network-2'])
    })

    it('are used when the network times cannot be read', async () => {
      mockFetchSummaries.mockRejectedValue(new Error('offline'))

      await useLoadWorkspace()(saved([style('s')], { 'network-1': 's' }))

      expect(await bindings()).toEqual({ 'network-1': ['s', true] })
    })

    // The next save then still says which version the style goes with, and a
    // later opening can find the change this one could not see
    it.each([
      ['recorded', 1000, 1000],
      ['not recorded, the time of the workspace', undefined, 2000],
    ])(
      'keep the version of the network they go with: %s',
      async (_label, recorded, expected) => {
        mockFetchSummaries.mockRejectedValue(new Error('offline'))

        await useLoadWorkspace()(
          saved([style('s')], { 'network-1': 's' }, recorded),
        )

        const [binding] = await getAllStyleBindingsFromDb()
        expect(binding.networkModified).toBe(expected)
      },
    )

    it('are used when NDEx does not answer in time', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        mockFetchSummaries.mockReturnValue(new Promise(() => {}))
        const opened = useLoadWorkspace()(
          saved([style('s')], { 'network-1': 's' }),
        )
        await vi.waitFor(() => expect(mockFetchSummaries).toHaveBeenCalled())
        await vi.advanceTimersByTimeAsync(NETWORK_TIMES_TIMEOUT_MS)
        vi.useRealTimers()
        await opened
      } finally {
        vi.useRealTimers()
      }

      expect(await bindings()).toEqual({ 'network-1': ['s', true] })
    })

    // A crafted document could choose the style of a network added later
    it('do not reach a network that is not in the workspace', async () => {
      const workspace = saved([style('s')], { 'network-1': 's' })
      const { bindings: list } = workspace.options!.visualStyles as {
        bindings: unknown[]
      }
      list.push({ networkId: 'elsewhere', styleId: 's' })

      await useLoadWorkspace()(workspace)

      expect(await bindings()).toEqual({ 'network-1': ['s', true] })
      expect(mockFetchSummaries).toHaveBeenCalledWith(['network-1'], undefined)
    })

    it('replace a changed preset, but no favorite', async () => {
      await putSharedStyleToDb({ ...minimal, visualStyle: colored('#BBBBBB') })
      const favorite = style('fav', { favorite: true })
      await putSharedStyleToDb(favorite)

      await useLoadWorkspace()(
        saved(
          [
            { ...minimal, visualStyle: colored('#AAAAAA') },
            style('fav', { visualStyle: colored('#CCCCCC') }),
          ],
          { 'network-1': FALLBACK_STYLE_ID, 'network-2': 'fav' },
        ),
      )

      const preset = await getSharedStyleFromDb(FALLBACK_STYLE_ID)
      expect(preset?.visualStyle[BG].defaultValue).toBe('#AAAAAA')
      expect(await getSharedStyleFromDb('fav')).toEqual({
        ...favorite,
        carriedOver: true,
      })
      const all = await getAllSharedStylesFromDb()
      expect(all.map((s) => s.name).sort()).toEqual(['Minimal', 'fav', 'fav 2'])
    })

    it('drop local changes to a preset saved unchanged', async () => {
      await putSharedStyleToDb({ ...minimal, visualStyle: colored('#BBBBBB') })

      await useLoadWorkspace()(
        saved([minimal], { 'network-1': FALLBACK_STYLE_ID }),
      )

      expect(await getSharedStyleFromDb(FALLBACK_STYLE_ID)).toBeUndefined()
      // Nor does the next start bring them back
      expect(await profileDb.readKeptStyles()).toEqual([])
    })

    it('bring the changes to a preset no network uses', async () => {
      await useLoadWorkspace()(
        saved([{ ...minimal, visualStyle: colored('#AAAAAA') }], {}),
      )

      const preset = await getSharedStyleFromDb(FALLBACK_STYLE_ID)
      expect(preset?.visualStyle[BG].defaultValue).toBe('#AAAAAA')
      expect(mockFetchSummaries).not.toHaveBeenCalled()
    })

    // The copy stays when the favorites could not be put back, and the next
    // start adds what is missing
    it('do not take the place of a favorite still to be put back', async () => {
      await profileDb.saveKeptStyles([style('fav', { favorite: true })])
      const putBack = vi
        .spyOn(dbModule, 'addMissingSharedStylesToDb')
        .mockRejectedValue(new Error('full'))

      try {
        await useLoadWorkspace()(
          saved([style('fav', { visualStyle: colored('#CCCCCC') })], {
            'network-1': 'fav',
          }),
        )
      } finally {
        putBack.mockRestore()
      }

      expect(await getSharedStyleFromDb('fav')).toBeUndefined()
      expect((await profileDb.readKeptStyles()).map((s) => s.id)).toEqual([
        'fav',
      ])
    })

    it('are ignored when they cannot be read, and the workspace opens', async () => {
      await useLoadWorkspace()(
        remoteWorkspace('workspace-1', { visualStyles: { version: 99 } }),
      )

      expect(await getAllSharedStylesFromDb()).toEqual([])
      expect((await getWorkspaceFromDb('workspace-1')).id).toBe('workspace-1')
      expect(mockFetchSummaries).not.toHaveBeenCalled()
    })
  })

  // #1162
  describe('filters saved in the workspace', () => {
    const hubs: WorkspaceFilter = {
      ...createWorkspaceFilter('f1', 'Hubs', DisplayMode.SHOW_HIDE),
      root: createCompositeFilter(MatchType.ANY, [createDegreeFilter()]),
    }
    const withFilters = (filters: unknown): RemoteWorkspace =>
      remoteWorkspace('workspace-1', { currentNetwork: 'network-1', filters })

    it('replace the filters of the current workspace', async () => {
      await putWorkspaceFilterToDb(createWorkspaceFilter('old', 'Old'))
      await putAppliedWorkspaceFilterToDb('network-1', {
        filterId: 'old',
        displayMode: DisplayMode.SELECT,
      })

      await useLoadWorkspace()(
        withFilters(
          JSON.parse(JSON.stringify(buildWorkspaceFilters({ f1: hubs }))),
        ),
      )

      expect(await getAllWorkspaceFiltersFromDb()).toEqual([hubs])
      expect(await getAllAppliedWorkspaceFiltersFromDb()).toEqual({})
    })

    it.each([
      ['has none', undefined],
      ['has some that cannot be read', { version: 99, filters: [] }],
    ])('open without filters when the document %s', async (_label, filters) => {
      await putWorkspaceFilterToDb(createWorkspaceFilter('old', 'Old'))

      await useLoadWorkspace()(withFilters(filters))

      expect(await getAllWorkspaceFiltersFromDb()).toEqual([])
      expect((await getWorkspaceFromDb('workspace-1')).id).toBe('workspace-1')
    })
  })

  // #1026: installs and on/off states belong to this browser. A workspace
  // from NDEx is untrusted input and must not change them.
  describe('installed apps', () => {
    it('leaves installs and on/off states as they were, whatever the remote options list', async () => {
      const before = [
        clientApp('kept', AppStatus.Active),
        clientApp('off', AppStatus.Inactive),
        serviceApp('https://service.example.org/kept'),
      ]
      await putInstalledApps(before)
      const loadWorkspace = useLoadWorkspace()

      await loadWorkspace(
        remoteWorkspace('workspace-1', {
          currentNetwork: 'network-1',
          // Turns 'off' on and 'kept' off, adds 'remote', and lists another
          // service while leaving out the one installed here.
          activeApps: ['off', 'remote'],
          serviceApps: ['https://attacker.example.org/service'],
          installedApps: [
            {
              ...clientApp('remote', AppStatus.Active),
              entry: {
                id: 'remote',
                url: 'https://attacker.example.org/remoteEntry.js',
                author: 'x',
              },
            },
            { ...clientApp('kept', AppStatus.Inactive) },
          ],
        }),
      )

      expect(await installedNow()).toEqual(
        [...before].sort((a, b) =>
          `${a.type}${a.id}`.localeCompare(`${b.type}${b.id}`),
        ),
      )
      // Not even fetched: nothing from the remote lists is acted on.
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('installs nothing in a browser that has no apps', async () => {
      const loadWorkspace = useLoadWorkspace()

      await loadWorkspace(
        remoteWorkspace('workspace-1', {
          activeApps: ['a'],
          serviceApps: ['https://service.example.org/v1'],
          installedApps: [clientApp('a', AppStatus.Active)],
        }),
      )

      expect(await readInstalledApps()).toEqual([])
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    // Review on #1029: after a failed boot copy, cyweb-db still holds the
    // apps, and deleting it would lose them.
    describe('after a boot that could not copy the installed apps', () => {
      beforeEach(async () => {
        mockMoveFailed.mockReturnValue(true)
        await putWorkspaceToDb({ ...createWorkspace(), id: 'current-ws' })
      })

      afterEach(() => {
        mockMoveFailed.mockReturnValue(false)
        mockMoveApps.mockResolvedValue('moved')
      })

      it('copies them first, then loads', async () => {
        mockMoveApps.mockResolvedValueOnce('moved')
        const loadWorkspace = useLoadWorkspace()

        await loadWorkspace(remoteWorkspace('workspace-1'))

        expect(mockMoveApps).toHaveBeenCalled()
        expect((await getWorkspaceFromDb('workspace-1')).id).toBe('workspace-1')
      })

      it('refuses to load, deleting nothing, when they still cannot be copied', async () => {
        mockMoveApps.mockResolvedValueOnce('failed')
        const loadWorkspace = useLoadWorkspace()

        await expect(
          loadWorkspace(remoteWorkspace('workspace-1')),
        ).rejects.toThrow(/installed apps/)

        expect((await getWorkspaceFromDb('current-ws')).id).toBe('current-ws')
      })
    })

    it('keeps the App Manager catalog source', async () => {
      const source = { type: 'url', url: 'https://apps.example.org/apps.json' }
      await putProfileSetting(MANIFEST_SOURCE_SETTING, source)
      const loadWorkspace = useLoadWorkspace()

      await loadWorkspace(remoteWorkspace('workspace-1'))

      expect(await getProfileSetting(MANIFEST_SOURCE_SETTING)).toEqual(source)
    })
  })
})
