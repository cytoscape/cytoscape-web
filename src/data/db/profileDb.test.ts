// @vitest-environment node
import Dexie from 'dexie'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { logDb, logModel } from '../../debug'
import {
  InstalledClientApp,
  InstalledServiceApp,
} from '../../models/AppModel/InstalledApp'
import {
  FALLBACK_STYLE_ID,
  SharedStyle,
  VisualPropertyName,
} from '../../models/VisualStyleModel'
import {
  getBuiltinStyle,
  isSameVisualStyle,
} from '../../models/VisualStyleModel/impl/sharedStyleImpl'
import * as VisualStyleImpl from '../../models/VisualStyleModel/impl/visualStyleImpl'
import {
  closeProfileDb,
  commitAppsMove,
  deleteInstalledApp,
  deleteKeptStyles,
  deleteProfileDb,
  deleteProfileSetting,
  getProfileSetting,
  MANIFEST_SOURCE_SETTING,
  PROFILE_DB_NAME,
  ProfileStoreNames,
  putInstalledApp,
  putInstalledApps,
  putProfileSetting,
  readInstalledApps,
  readKeptStyles,
  saveInstalledServiceApp,
  saveKeptStyles,
} from './profileDb'
import { sharedStyleToRow } from './serialization/sharedStyleRows'

const clientApp = (
  id: string,
  status: InstalledClientApp['status'] = 'active',
): InstalledClientApp => ({
  type: 'client',
  id,
  entry: {
    id,
    url: `https://apps.cytoscape.org/web/${id}/1.0.0/remoteEntry.js`,
    author: 'Test',
  },
  status,
  source: 'appstore',
  installedAt: '2026-12-01T00:00:00.000Z',
})

const metadata = (name = 'Service'): InstalledServiceApp['metadata'] => ({
  name,
  version: '1.0.0',
  cyWebActions: [],
  cyWebMenuItem: { root: 'Apps', path: [] },
  author: null,
  citation: null,
  parameters: [],
})

const serviceApp = (url: string): InstalledServiceApp => ({
  type: 'service',
  id: url,
  metadata: metadata(),
  source: 'snapshot',
  installedAt: '2026-01-01T00:00:00.000Z',
})

/** A built-in style (preset) with one default changed. */
const editedPreset = (
  id: string = FALLBACK_STYLE_ID,
  color = '#123456',
): SharedStyle => {
  const preset = getBuiltinStyle(id)!
  return {
    ...preset,
    visualStyle: VisualStyleImpl.setDefault(
      preset.visualStyle,
      VisualPropertyName.NodeBackgroundColor,
      color,
    ),
  }
}

/** Installed apps in a stable order. */
const readSorted = async () =>
  (await readInstalledApps()).sort((a, b) =>
    `${a.type}${a.id}`.localeCompare(`${b.type}${b.id}`),
  )

/** The object stores of a database, read without Dexie. */
const objectStoresOf = async (name: string): Promise<string[]> =>
  await new Promise<string[]>((resolve, reject) => {
    const request = indexedDB.open(name)
    request.onsuccess = () => {
      const stores = Array.from(request.result.objectStoreNames)
      request.result.close()
      resolve(stores)
    }
    request.onerror = () => reject(request.error)
  })

afterEach(async () => {
  vi.restoreAllMocks()
  await deleteProfileDb()
})

describe('profile database', () => {
  it('is the browser-level database, not the workspace one', () => {
    expect(PROFILE_DB_NAME).toBe('cyweb-profile-db')
  })

  it('returns undefined for a setting that was never saved', async () => {
    expect(await getProfileSetting('missing')).toBeUndefined()
  })

  it('reads back what was saved', async () => {
    await putProfileSetting('llmQueryOptions', { provider: 'ollama' })

    expect(await getProfileSetting('llmQueryOptions')).toEqual({
      provider: 'ollama',
    })
  })

  it('replaces a setting saved under the same key', async () => {
    await putProfileSetting('k', 'first')
    await putProfileSetting('k', 'second')

    expect(await getProfileSetting('k')).toBe('second')
  })

  it('deletes one setting and leaves the others', async () => {
    await putProfileSetting('a', 1)
    await putProfileSetting('b', 2)

    await deleteProfileSetting('a')

    expect(await getProfileSetting('a')).toBeUndefined()
    expect(await getProfileSetting('b')).toBe(2)
  })

  it('survives a close: the next call reopens it', async () => {
    await putProfileSetting('k', 'kept')

    closeProfileDb()

    expect(await getProfileSetting('k')).toBe('kept')
  })

  it('holds the settings, installed-apps and styles stores and nothing else', async () => {
    await putProfileSetting('k', 'v')
    closeProfileDb()

    expect((await objectStoresOf(PROFILE_DB_NAME)).sort()).toEqual(
      [
        ProfileStoreNames.InstalledApps,
        ProfileStoreNames.Settings,
        ProfileStoreNames.Styles,
      ].sort(),
    )
  })

  // Every development deploy since #1026 created this database at version 2
  // (#1071).
  it('adds the styles store to a version-2 database and keeps its settings and apps', async () => {
    await deleteProfileDb()
    const v2 = new Dexie(PROFILE_DB_NAME, { addons: [] })
    v2.version(2).stores({
      settings: 'key',
      installedApps: '[type+id], type',
    })
    await v2.open()
    await v2.table('settings').put({ key: 'llmQueryOptions', value: 'kept' })
    await v2.table('installedApps').put(clientApp('hello'))
    v2.close()

    await saveKeptStyles([editedPreset()])

    expect(await getProfileSetting('llmQueryOptions')).toBe('kept')
    expect(await readInstalledApps()).toEqual([clientApp('hello')])
    expect(await readKeptStyles()).toHaveLength(1)
  })

  // v1.1.1 and every development deploy since #849 created this database at
  // version 1. Dexie 3 does not add a store to a version already on disk, so
  // the installed-apps store needs version 2 (#1026).
  it('adds the installed-apps store to a version-1 database and keeps its settings', async () => {
    await deleteProfileDb()
    const v1 = new Dexie(PROFILE_DB_NAME, { addons: [] })
    v1.version(1).stores({ settings: 'key' })
    await v1.open()
    await v1.table('settings').put({ key: 'llmQueryOptions', value: 'kept' })
    v1.close()

    await putInstalledApp(clientApp('hello'))

    expect(await getProfileSetting('llmQueryOptions')).toBe('kept')
    expect(await readInstalledApps()).toEqual([clientApp('hello')])
  })

  it('treats a prototype-polluting key as an ordinary key', async () => {
    await putProfileSetting('__proto__', { polluted: true })

    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(await getProfileSetting('__proto__')).toEqual({ polluted: true })
    expect(await getProfileSetting('other')).toBeUndefined()
  })

  it('reports an unreadable database as a missing setting', async () => {
    await putProfileSetting('k', 'v')
    closeProfileDb()
    const warn = vi.spyOn(logDb, 'warn').mockImplementation(() => {})
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new Error('IndexedDB is not available')
    })

    expect(await getProfileSetting('k')).toBeUndefined()
    expect(warn).toHaveBeenCalled()
  })

  it('rejects a write the database cannot take', async () => {
    closeProfileDb()
    vi.spyOn(logDb, 'error').mockImplementation(() => {})
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      throw new Error('IndexedDB is not available')
    })

    await expect(putProfileSetting('k', 'v')).rejects.toThrow()
  })

  // Open Workspace deletes cyweb-db. The styles that outlive it are copied
  // here first, and put back after the delete (keptStyles.ts)
  describe('kept styles', () => {
    const favorite = (): SharedStyle => ({
      ...editedPreset(),
      id: 'fav',
      name: 'Mine',
      kind: 'workspace',
      favorite: true,
    })

    it('reads back edited presets and favorites', async () => {
      await saveKeptStyles([editedPreset(), favorite()])

      const read = await readKeptStyles()
      expect(read.map((style) => style.id).sort()).toEqual([
        'fav',
        FALLBACK_STYLE_ID,
      ])
      const preset = read.find((style) => style.kind === 'builtin')!
      expect(
        isSameVisualStyle(preset.visualStyle, editedPreset().visualStyle),
      ).toBe(true)
      expect(read.find((style) => style.id === 'fav')?.favorite).toBe(true)
    })

    it('replaces a copy with the same id, keeps the others, and deletes by id', async () => {
      await saveKeptStyles([editedPreset(FALLBACK_STYLE_ID, '#111111')])
      await saveKeptStyles([
        editedPreset(FALLBACK_STYLE_ID, '#222222'),
        favorite(),
      ])
      await deleteKeptStyles(['fav'])

      const read = await readKeptStyles()
      expect(read).toHaveLength(1)
      expect(
        read[0].visualStyle[VisualPropertyName.NodeBackgroundColor]
          .defaultValue,
      ).toBe('#222222')
    })

    it('skips unreadable rows and styles that do not outlive the workspace', async () => {
      const warn = vi.spyOn(logDb, 'warn').mockImplementation(() => {})
      await saveKeptStyles([editedPreset()])
      const db = new Dexie(PROFILE_DB_NAME, { addons: [] })
      await db.open()
      await db
        .table(ProfileStoreNames.Styles)
        .bulkPut([
          { id: 'broken', name: 'Broken' },
          sharedStyleToRow({ ...favorite(), id: 'plain', favorite: undefined }),
        ])
      db.close()

      expect((await readKeptStyles()).map((s) => s.id)).toEqual([
        FALLBACK_STYLE_ID,
      ])
      expect(warn).toHaveBeenCalled()
    })

    it('rejects a read or write the database cannot serve', async () => {
      closeProfileDb()
      vi.spyOn(indexedDB, 'open').mockImplementation(() => {
        throw new Error('IndexedDB is not available')
      })

      await expect(readKeptStyles()).rejects.toThrow()
      await expect(saveKeptStyles([editedPreset()])).rejects.toThrow()
      await expect(deleteKeptStyles([FALLBACK_STYLE_ID])).rejects.toThrow()
    })
  })

  describe('installed apps', () => {
    it('reads back client and service apps', async () => {
      await putInstalledApps([
        clientApp('hello'),
        serviceApp('https://service.example.org/v1'),
      ])

      expect(await readSorted()).toEqual([
        clientApp('hello'),
        serviceApp('https://service.example.org/v1'),
      ])
    })

    it('replaces a record with the same key and deletes one by key', async () => {
      await putInstalledApp(clientApp('hello', 'active'))
      await putInstalledApp(clientApp('hello', 'inactive'))
      await putInstalledApp(serviceApp('https://service.example.org/v1'))

      expect(
        (await readInstalledApps()).filter((a) => a.type === 'client'),
      ).toEqual([clientApp('hello', 'inactive')])

      await deleteInstalledApp('client', 'hello')

      expect(await readInstalledApps()).toEqual([
        serviceApp('https://service.example.org/v1'),
      ])
    })

    it('skips invalid rows and keeps the valid ones', async () => {
      const warn = vi.spyOn(logModel, 'warn').mockImplementation(() => {})
      vi.spyOn(logModel, 'info').mockImplementation(() => {})
      const { url: _url, ...entryWithoutUrl } = clientApp('nourl').entry
      const invalid: unknown[] = [
        // A client entry without a url: nothing to load.
        { ...clientApp('nourl'), entry: entryWithoutUrl },
        // A client entry whose url is not a URL.
        {
          ...clientApp('badurl'),
          entry: { ...clientApp('badurl').entry, url: 'javascript:alert(1)' },
        },
        // The key and the entry disagree.
        { ...clientApp('hello'), id: 'other' },
        // An unknown status.
        { ...clientApp('status'), status: 'running' },
        // Service metadata without a name.
        {
          ...serviceApp('https://service.example.org/noname'),
          metadata: { ...metadata(), name: undefined },
        },
        // Service metadata whose cyWebActions is not a list.
        {
          ...serviceApp('https://service.example.org/actions'),
          metadata: { ...metadata(), cyWebActions: 'updateNetwork' },
        },
        // A service id that is not an http(s) URL.
        { ...serviceApp('https://x.example.org'), id: 'javascript:alert(1)' },
        // An unknown record type.
        { type: 'plugin', id: 'x', source: 'appstore', installedAt: '' },
      ]
      for (const row of invalid) {
        await putInstalledApp(row as InstalledClientApp)
      }
      await putInstalledApp(clientApp('valid'))

      expect(await readInstalledApps()).toEqual([clientApp('valid')])
      expect(warn).toHaveBeenCalledTimes(invalid.length)
    })

    // A record without its key is one IndexedDB refuses, which makes the
    // write itself reject (as a quota error or a closed database would).
    it('rejects when the database refuses a write', async () => {
      vi.spyOn(logDb, 'error').mockImplementation(() => {})
      const keyless = { type: 'client' } as unknown as InstalledClientApp

      await expect(putInstalledApp(keyless)).rejects.toThrow()
      await expect(putInstalledApps([keyless])).rejects.toThrow()
      await expect(
        deleteInstalledApp('client', undefined as unknown as string),
      ).rejects.toThrow()
    })

    it('rejects a read the database cannot serve', async () => {
      closeProfileDb()
      vi.spyOn(indexedDB, 'open').mockImplementation(() => {
        throw new Error('IndexedDB is not available')
      })

      await expect(readInstalledApps()).rejects.toThrow()
    })

    it('saves a new service app as an App Store install', async () => {
      const saved = await saveInstalledServiceApp(
        'https://service.example.org/v1',
        metadata(),
      )

      expect(saved.source).toBe('appstore')
      expect(await readInstalledApps()).toEqual([saved])
    })

    it('keeps the provenance and install time when the metadata changes', async () => {
      await putInstalledApp(serviceApp('https://service.example.org/v1'))

      await saveInstalledServiceApp(
        'https://service.example.org/v1',
        metadata('Renamed'),
      )

      expect(await readInstalledApps()).toEqual([
        {
          ...serviceApp('https://service.example.org/v1'),
          metadata: metadata('Renamed'),
        },
      ])
    })
  })

  describe('commitAppsMove', () => {
    const source = { type: 'url', url: 'https://apps.example.org/apps.json' }

    it('writes the records and the settings', async () => {
      const records = [
        clientApp('hello'),
        serviceApp('https://service.example.org/v1'),
      ]

      await commitAppsMove(records, { [MANIFEST_SOURCE_SETTING]: source })

      expect(await readSorted()).toEqual(records)
      expect(await getProfileSetting(MANIFEST_SOURCE_SETTING)).toEqual(source)
    })

    it('skips a setting with no value', async () => {
      await commitAppsMove([], { [MANIFEST_SOURCE_SETTING]: undefined })

      expect(await getProfileSetting(MANIFEST_SOURCE_SETTING)).toBeUndefined()
    })

    it('keeps a record and a setting already saved under the same key', async () => {
      await putInstalledApp(clientApp('hello', 'inactive'))
      const newer = { type: 'inline', content: '[]' }
      await putProfileSetting(MANIFEST_SOURCE_SETTING, newer)

      await commitAppsMove([clientApp('hello', 'active'), clientApp('other')], {
        [MANIFEST_SOURCE_SETTING]: source,
      })

      expect(await readSorted()).toEqual([
        clientApp('hello', 'inactive'),
        clientApp('other'),
      ])
      expect(await getProfileSetting(MANIFEST_SOURCE_SETTING)).toEqual(newer)
    })

    it('rejects, and writes nothing, when the database cannot take it', async () => {
      closeProfileDb()
      const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
        throw new Error('IndexedDB is not available')
      })

      await expect(commitAppsMove([clientApp('hello')])).rejects.toThrow()

      open.mockRestore()
      closeProfileDb()
      expect(await readInstalledApps()).toEqual([])
    })
  })
})
