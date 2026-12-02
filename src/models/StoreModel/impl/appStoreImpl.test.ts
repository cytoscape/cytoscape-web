// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { AppCatalogEntry } from '../../AppModel/AppCatalogEntry'
import { AppStatus } from '../../AppModel/AppStatus'
import { CyApp } from '../../AppModel/CyApp'
import {
  InstalledClientApp,
  InstalledServiceApp,
} from '../../AppModel/InstalledApp'
import { ServiceApp } from '../../AppModel/ServiceApp'
import { ServiceAppTask } from '../../AppModel/ServiceAppTask'
import { ServiceStatus } from '../../AppModel/ServiceStatus'
import {
  add,
  addService,
  AppState,
  refreshService,
  clearCurrentTask,
  removeApp,
  removeService,
  restore,
  setCatalog,
  setCurrentTask,
  setLoadedEntry,
  setLoadFailed,
  setStatus,
  updateInputColumn,
  putInstalledClientApp,
  removeInstalledClientApp,
  setInstalledApps,
  updateServiceParameter,
} from './appStoreImpl'

const createDefaultState = (): AppState => {
  return {
    apps: {},
    serviceApps: {},
    installedClientApps: {},
    installedAppsReadOnly: false,
    currentTask: undefined,
    catalog: {},
    catalogSources: {},
    manifestIds: [],
    loadStates: {},
    loadErrors: {},
    loadedEntries: {},
    manifestSource: undefined,
  }
}

const createTestApp = (id: string): CyApp => {
  return {
    id,
    name: `App ${id}`,
    status: AppStatus.Inactive,
  } as CyApp
}

const createTestServiceApp = (url: string): ServiceApp => {
  return {
    url,
    name: `Service ${url}`,
    parameters: [],
    description: '',
    version: '',
    cyWebActions: [],
    cyWebMenuItem: {} as any,
    author: '',
    citation: '',
  } as ServiceApp
}

describe('AppStoreImpl', () => {
  describe('restore', () => {
    it('should restore apps from database', () => {
      const state = createDefaultState()
      const app1 = createTestApp('app-1')
      const app2 = createTestApp('app-2')
      const apps = [app1, app2]

      const result = restore(state, apps)

      expect(result.apps['app-1']).toEqual(app1)
      expect(result.apps['app-2']).toEqual(app2)
      expect(result).not.toBe(state) // Immutability check
    })

    it('drops legacy components from a restored record', () => {
      // A workspace saved before #786 still has the field on its app records.
      const state = createDefaultState()
      const legacy = {
        ...createTestApp('app-1'),
        components: [{ id: 'Panel', type: 'panel' }],
      }

      const result = restore(state, [legacy as any])

      expect(result.apps['app-1']).toEqual(createTestApp('app-1'))
    })
  })

  describe('installed app records', () => {
    const clientRecord = (id: string): InstalledClientApp => ({
      type: 'client',
      id,
      entry: {
        id,
        url: `https://apps.example.org/${id}/remoteEntry.js`,
        author: 'Test',
      },
      status: AppStatus.Active,
      source: 'appstore',
      installedAt: '2026-12-01T00:00:00.000Z',
    })

    it('splits records into client records by id and service apps by URL', () => {
      const { url: _url, ...metadata } = createTestServiceApp(
        'https://example.com/service',
      )
      const service: InstalledServiceApp = {
        type: 'service',
        id: 'https://example.com/service',
        metadata,
        source: 'appstore',
        installedAt: '2026-12-01T00:00:00.000Z',
      }

      const result = setInstalledApps(createDefaultState(), [
        clientRecord('a'),
        service,
      ])

      expect(result.installedClientApps).toEqual({ a: clientRecord('a') })
      expect(result.serviceApps).toEqual({
        'https://example.com/service': createTestServiceApp(
          'https://example.com/service',
        ),
      })
    })

    it('replaces what the session held before', () => {
      const state = putInstalledClientApp(
        createDefaultState(),
        clientRecord('old'),
      )

      const result = setInstalledApps(state, [clientRecord('new')])

      expect(Object.keys(result.installedClientApps)).toEqual(['new'])
      expect(result.serviceApps).toEqual({})
    })

    // Review on #1029: app ids are any JS identifier.
    it('keeps an app id like __proto__ or constructor an ordinary key', () => {
      const result = setInstalledApps(createDefaultState(), [
        clientRecord('__proto__'),
        clientRecord('constructor'),
      ])

      expect(Object.getPrototypeOf(result.installedClientApps)).toBe(
        Object.prototype,
      )
      expect(Object.keys(result.installedClientApps).sort()).toEqual([
        '__proto__',
        'constructor',
      ])
      expect(
        Object.getOwnPropertyDescriptor(result.installedClientApps, '__proto__')
          ?.value,
      ).toEqual(clientRecord('__proto__'))
    })

    it('adds, replaces and removes one client record', () => {
      let state = putInstalledClientApp(createDefaultState(), clientRecord('a'))
      state = putInstalledClientApp(state, {
        ...clientRecord('a'),
        status: AppStatus.Inactive,
      })
      expect(state.installedClientApps.a.status).toBe(AppStatus.Inactive)

      state = removeInstalledClientApp(state, 'a')
      expect(state.installedClientApps).toEqual({})
    })
  })

  describe('add', () => {
    it('should add an app', () => {
      const state = createDefaultState()
      const app = createTestApp('app-1')

      const result = add(state, app, undefined)

      expect(result.apps['app-1']).toBeDefined()
      expect(result.apps['app-1'].status).toBe(AppStatus.Inactive)
      expect(result).not.toBe(state) // Immutability check
    })

    // `CyApp.components` was removed in App API 1.0.0-beta.5 (#786). An app
    // bundle is untyped at runtime and an old workspace record still carries
    // the field, so the store drops it wherever an app record comes in.
    const legacyComponents = [
      { id: 'Panel', type: 'panel', component: () => null },
      { id: 'MenuItem', type: 'menu', component: () => null },
    ]

    it('drops legacy components a brand-new app still declares', () => {
      const state = createDefaultState()
      const app = { ...createTestApp('app-1'), components: legacyComponents }

      const result = add(state, app as any, undefined)

      expect(result.apps['app-1']).toBeDefined()
      expect(result.apps['app-1']).not.toHaveProperty('components')
    })

    it('uses the cached app status and drops its legacy components', () => {
      const state = createDefaultState()
      const app = { ...createTestApp('app-1'), components: legacyComponents }
      const cachedApp = {
        ...createTestApp('app-1'),
        components: [{ id: 'Panel', type: 'panel' }],
        status: AppStatus.Active,
      }

      const result = add(state, app as any, cachedApp as any)

      expect(result.apps['app-1'].status).toBe(AppStatus.Active)
      expect(result.apps['app-1']).not.toHaveProperty('components')
    })

    it('drops legacy components from an app already in the store', () => {
      const restored = {
        ...createTestApp('app-1'),
        components: [{ id: 'Panel', type: 'panel' }],
      }
      const state = {
        ...createDefaultState(),
        apps: { 'app-1': restored as any },
      }
      const app = {
        ...createTestApp('app-1'),
        version: '2.0.0',
        components: legacyComponents,
      }

      const result = add(state, app as any, undefined)

      expect(Object.keys(result.apps)).toHaveLength(1)
      expect(result.apps['app-1'].version).toBe('2.0.0')
      expect(result.apps['app-1']).not.toHaveProperty('components')
    })

    it('never stores the resources of an app', () => {
      const state = createDefaultState()
      const app = {
        ...createTestApp('app-1'),
        resources: [{ slot: 'right-panel', id: 'P', component: () => null }],
      }

      const result = add(state, app as any, undefined)

      expect(result.apps['app-1']).not.toHaveProperty('resources')
    })

    it('should not add duplicate app (preserves single entry)', () => {
      const state = createDefaultState()
      const app = createTestApp('app-1')

      let result = add(state, app, undefined)
      result = add(result, app, undefined)

      expect(Object.keys(result.apps)).toHaveLength(1)
    })
  })

  describe('addService', () => {
    it('should add a service app', () => {
      const state = createDefaultState()
      const serviceApp = createTestServiceApp('https://example.com/service')

      const result = addService(state, serviceApp)

      expect(result.serviceApps['https://example.com/service']).toEqual(
        serviceApp,
      )
      expect(result).not.toBe(state) // Immutability check
    })

    it('should not add duplicate service app', () => {
      const state = createDefaultState()
      const serviceApp = createTestServiceApp('https://example.com/service')

      let result = addService(state, serviceApp)
      result = addService(result, serviceApp)

      expect(Object.keys(result.serviceApps)).toHaveLength(1)
    })
  })

  describe('removeService', () => {
    it('should remove a service app', () => {
      const state = createDefaultState()
      const serviceApp = createTestServiceApp('https://example.com/service')

      let result = addService(state, serviceApp)
      result = removeService(result, 'https://example.com/service')

      expect(result.serviceApps['https://example.com/service']).toBeUndefined()
      expect(result).not.toBe(state) // Immutability check
    })
  })

  describe('refreshService', () => {
    it('should overwrite an existing service app with new metadata', () => {
      const url = 'https://example.com/service'
      const state = createDefaultState()
      const original = createTestServiceApp(url)
      const added = addService(state, original)

      const updated = { ...createTestServiceApp(url), name: 'Renamed Service' }
      const result = refreshService(added, updated)

      expect(result.serviceApps[url].name).toBe('Renamed Service')
      expect(Object.keys(result.serviceApps)).toHaveLength(1)
      expect(result).not.toBe(added) // Immutability check
    })

    it('should add the service app when it is not already present', () => {
      const url = 'https://example.com/service'
      const state = createDefaultState()
      const serviceApp = createTestServiceApp(url)

      const result = refreshService(state, serviceApp)

      expect(result.serviceApps[url]).toEqual(serviceApp)
    })
  })

  describe('setStatus', () => {
    it('should set app status', () => {
      const state = createDefaultState()
      const app = createTestApp('app-1')

      let result = add(state, app, undefined)
      result = setStatus(result, 'app-1', AppStatus.Active)

      expect(result.apps['app-1'].status).toBe(AppStatus.Active)
      expect(result).not.toBe(state) // Immutability check
    })

    it('should handle non-existent app gracefully', () => {
      const state = createDefaultState()

      const result = setStatus(state, 'non-existent', AppStatus.Active)

      expect(result).toBe(state) // Should return unchanged
    })
  })

  describe('setCurrentTask', () => {
    it('should set current task', () => {
      const state = createDefaultState()
      const task: ServiceAppTask = {
        id: 'task-1',
        status: ServiceStatus.Processing,
        message: '',
        progress: 0,
      }

      const result = setCurrentTask(state, task)

      expect(result.currentTask).toEqual(task)
      expect(result).not.toBe(state) // Immutability check
    })
  })

  describe('clearCurrentTask', () => {
    it('should clear current task', () => {
      const state = createDefaultState()
      const task: ServiceAppTask = {
        id: 'task-1',
        status: ServiceStatus.Processing,
        message: '',
        progress: 0,
      }

      let result = setCurrentTask(state, task)
      result = clearCurrentTask(result)

      expect(result.currentTask).toBeUndefined()
      expect(result).not.toBe(state) // Immutability check
    })
  })

  describe('updateServiceParameter', () => {
    it('should update service parameter', () => {
      const state = createDefaultState()
      const url = 'https://example.com/service'
      const serviceApp: ServiceApp = {
        ...createTestServiceApp(url),
        parameters: [
          {
            displayName: 'param1',
            value: 'old-value',
          } as any,
        ],
      }

      let result = addService(state, serviceApp)
      result = updateServiceParameter(result, url, 'param1', 'new-value')

      const updatedServiceApp = result.serviceApps[url]
      const param = updatedServiceApp?.parameters.find(
        (p: any) => p.displayName === 'param1',
      )
      expect(param?.value).toBe('new-value')
      expect(result).not.toBe(state) // Immutability check
    })

    it('updates the last parameter when two share a key', () => {
      // Same displayName and same groups collapse to one key; the form shows
      // and the payload sends the last one's value, so the edit lands there.
      const state = createDefaultState()
      const url = 'https://example.com/service'
      const serviceApp: ServiceApp = {
        ...createTestServiceApp(url),
        parameters: [
          { displayName: 'dup', value: 'first' } as any,
          { displayName: 'dup', value: 'second' } as any,
        ],
      }

      let result = addService(state, serviceApp)
      result = updateServiceParameter(result, url, 'dup', 'edited')

      const values = result.serviceApps[url]?.parameters.map(
        (p: any) => p.value,
      )
      expect(values).toEqual(['first', 'edited'])
    })

    it('should handle non-existent service gracefully', () => {
      const state = createDefaultState()

      const result = updateServiceParameter(
        state,
        'non-existent',
        'param1',
        'value',
      )

      expect(result).toBe(state) // Should return unchanged
    })

    it('should handle non-existent parameter gracefully', () => {
      const state = createDefaultState()
      const serviceApp = createTestServiceApp('https://example.com/service')

      let result = addService(state, serviceApp)
      result = updateServiceParameter(
        result,
        'https://example.com/service',
        'non-existent',
        'value',
      )

      expect(result).toBe(result) // Should return unchanged
    })
  })

  describe('updateInputColumn', () => {
    it('should update input column', () => {
      const state = createDefaultState()
      const url = 'https://example.com/service'
      const serviceApp: ServiceApp = {
        ...createTestServiceApp(url),
        serviceInputDefinition: {
          inputColumns: [
            {
              name: 'col1',
              columnName: 'old-column',
              defaultColumnName: 'old-column',
              dataType: 'string' as any,
              allowMultipleSelection: false,
            },
          ],
          type: 'node' as any,
          scope: 'selected' as any,
          inputNetwork: {
            model: 'network' as any,
            format: 'cx2' as any,
          },
        },
      }

      let result = addService(state, serviceApp)
      result = updateInputColumn(result, url, 'col1', 'new-column')

      const updatedServiceApp = result.serviceApps[url]
      expect(
        updatedServiceApp?.serviceInputDefinition?.inputColumns[0].columnName,
      ).toBe('new-column')
      expect(result).not.toBe(state) // Immutability check
    })

    it('should handle non-existent service gracefully', () => {
      const state = createDefaultState()

      const result = updateInputColumn(
        state,
        'non-existent',
        'col1',
        'new-column',
      )

      expect(result).toBe(state) // Should return unchanged
    })

    it('should handle non-existent input column gracefully', () => {
      const state = createDefaultState()
      const serviceApp = createTestServiceApp('https://example.com/service')

      let result = addService(state, serviceApp)
      result = updateInputColumn(
        result,
        'https://example.com/service',
        'non-existent',
        'new-column',
      )

      expect(result).toBe(result) // Should return unchanged
    })
  })

  describe('immutability', () => {
    it('should not mutate the original state', () => {
      const original = createDefaultState()
      const originalApps = original.apps
      const originalServiceApps = original.serviceApps

      let state = add(original, createTestApp('app-1'), undefined)
      state = addService(
        state,
        createTestServiceApp('https://example.com/service'),
      )
      state = setStatus(state, 'app-1', AppStatus.Active)
      state = setCurrentTask(state, {
        id: 'task-1',
        status: ServiceStatus.Processing,
        message: '',
        progress: 0,
      })
      state = clearCurrentTask(state)
      state = removeService(state, 'https://example.com/service')

      // The chained operations produce a new state object
      expect(state).not.toBe(original)

      // Verify original is unchanged
      expect(original.apps).toBe(originalApps)
      expect(original.serviceApps).toBe(originalServiceApps)
      expect(original.apps).toEqual({})
      expect(original.serviceApps).toEqual({})
      expect(original.currentTask).toBeUndefined()
    })
  })
  describe('setCatalog', () => {
    const catalogEntry = (id: string) => ({
      id,
      url: `https://apps.cytoscape.org/web/${id}/remoteEntry.js`,
      author: 'Test',
    })

    it('defaults every source to manifest when sources is omitted', () => {
      const state = setCatalog(createDefaultState(), [
        catalogEntry('a'),
        catalogEntry('b'),
      ])
      expect(state.catalogSources).toEqual({ a: 'manifest', b: 'manifest' })
    })

    it('derives manifestIds from the manifest sources when omitted', () => {
      const state = setCatalog(
        createDefaultState(),
        [catalogEntry('a'), catalogEntry('z')],
        { a: 'manifest', z: 'appstore' },
      )
      expect(state.manifestIds).toEqual(['a'])
    })

    it('keeps an explicit manifestIds even when the source is shadowed', () => {
      const state = setCatalog(
        createDefaultState(),
        [catalogEntry('hello')],
        { hello: 'snapshot' },
        ['hello'],
      )
      expect(state.catalogSources.hello).toBe('snapshot')
      expect(state.manifestIds).toEqual(['hello'])
    })

    it('replaces the previous catalog and manifestIds', () => {
      const first = setCatalog(createDefaultState(), [catalogEntry('a')])
      const second = setCatalog(first, [catalogEntry('b')], undefined, ['b'])
      expect(Object.keys(second.catalog)).toEqual(['b'])
      expect(second.manifestIds).toEqual(['b'])
    })

    // A non-retryable failure leaves the row with no control at all, so a
    // manifest refresh that corrects the URL has to retire it (#719).
    it('drops a failure recorded against a URL the new entry replaced', () => {
      const failed = setLoadFailed(
        setCatalog(createDefaultState(), [catalogEntry('a')]),
        'a',
        {
          code: 'id-mismatch',
          url: catalogEntry('a').url,
          expected: 'a',
          received: 'A',
        },
      )

      const refreshed = setCatalog(failed, [
        { ...catalogEntry('a'), url: 'https://apps.example.org/a/entry.js' },
      ])

      expect(refreshed.loadErrors.a).toBeUndefined()
      expect(refreshed.loadStates.a).toBeUndefined()
    })

    it('keeps the failure when the entry URL is unchanged', () => {
      const failed = setLoadFailed(
        setCatalog(createDefaultState(), [catalogEntry('a')]),
        'a',
        { code: 'no-app-config', url: catalogEntry('a').url },
      )

      const refreshed = setCatalog(failed, [catalogEntry('a')])

      expect(refreshed.loadErrors.a).toEqual({
        code: 'no-app-config',
        url: catalogEntry('a').url,
      })
      expect(refreshed.loadStates.a).toBe('failed')
    })

    // A failure kept past a removal is invisible — the orphan row skips failed
    // ids — until the manifest ships the app again, and then it resurrects on
    // a row that has no control.
    it('drops a failure when the catalog no longer carries the entry', () => {
      const failed = setLoadFailed(
        setCatalog(createDefaultState(), [catalogEntry('a')]),
        'a',
        { code: 'no-app-config', url: catalogEntry('a').url },
      )

      const removed = setCatalog(failed, [catalogEntry('b')])
      expect(removed.loadErrors.a).toBeUndefined()
      expect(removed.loadStates.a).toBeUndefined()

      const restored = setCatalog(removed, [catalogEntry('a')])
      expect(restored.loadStates.a).toBeUndefined()
    })

    // mount-failed names no URL, and it already keeps its Retry control.
    it('keeps a mount failure across a catalog replacement', () => {
      const failed = setLoadFailed(
        setCatalog(createDefaultState(), [catalogEntry('a')]),
        'a',
        { code: 'mount-failed', message: 'boom' },
      )

      const refreshed = setCatalog(failed, [
        { ...catalogEntry('a'), url: 'https://apps.example.org/a/entry.js' },
      ])

      expect(refreshed.loadErrors.a).toEqual({
        code: 'mount-failed',
        message: 'boom',
      })
      expect(refreshed.loadStates.a).toBe('failed')
    })

    // Review: an incompatibility carries no URL, so the URL rule above kept it
    // after a refresh to a compatible version, and the row stayed blocked
    // until a reload. It describes the entry it was recorded against, and App
    // Manager derives it from the current entry anyway.
    it('drops an incompatibility on every catalog replacement', () => {
      const failed = setLoadFailed(
        setCatalog(createDefaultState(), [catalogEntry('a')]),
        'a',
        { code: 'incompatible-host', range: '>=999.0.0', hostVersion: '1.1.1' },
      )

      const refreshed = setCatalog(failed, [catalogEntry('a')])

      expect(refreshed.loadErrors.a).toBeUndefined()
      expect(refreshed.loadStates.a).toBeUndefined()
    })
  })

  describe('setLoadedEntry', () => {
    const v1: AppCatalogEntry = {
      id: 'a',
      url: 'https://apps.cytoscape.org/web/a/1.0.0/remoteEntry.js',
      author: 'Test',
      version: '1.0.0',
    }

    it('records the entry a module was loaded from, and clears it', () => {
      const loaded = setLoadedEntry(createDefaultState(), 'a', v1)
      expect(loaded.loadedEntries.a).toEqual(v1)

      const cleared = setLoadedEntry(loaded, 'a', undefined)
      expect(cleared.loadedEntries.a).toBeUndefined()
    })

    it('outlives a catalog refresh, which does not touch running apps', () => {
      const loaded = setLoadedEntry(createDefaultState(), 'a', v1)
      const refreshed = setCatalog(loaded, [
        {
          ...v1,
          version: '2.0.0',
          url: 'https://apps.cytoscape.org/web/a/2.0.0/remoteEntry.js',
        },
      ])
      expect(refreshed.loadedEntries.a).toEqual(v1)
    })

    it('is cleared when the app is removed', () => {
      const loaded = setLoadedEntry(createDefaultState(), 'a', v1)
      expect(removeApp(loaded, 'a').loadedEntries.a).toBeUndefined()
    })
  })
})
