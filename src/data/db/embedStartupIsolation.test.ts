import { afterEach, describe, expect, it, vi } from 'vitest'

describe('embed scope startup database isolation', () => {
  const originalPath = window.location.pathname

  afterEach(() => {
    window.history.replaceState({}, '', originalPath)
    vi.resetModules()
  })

  it('returns in-memory Dexie options even before initializeDb runs and leaves global IndexedDB untouched', async () => {
    window.history.replaceState(
      {},
      '',
      '/embed/00000000-0000-0000-0000-000000000001',
    )
    vi.resetModules()

    const beforeDbs = (await indexedDB.databases()).map((d) => d.name)

    const dbModule = await import('./index')
    const { openDatabaseForStartup } = await import('./startupOpen')

    expect(dbModule.DB_NAME).toBe('cyweb-embed-db')

    // Calling getDexieOptions() before initializeDb() must still resolve to
    // the in-memory backend, never {}.
    const opts = await dbModule.getDexieOptions()
    expect(opts.indexedDB).toBeDefined()
    expect(opts.indexedDB).not.toBe(indexedDB)
    expect(opts.addons).toEqual([])

    // Memoized: a second call returns the exact same backend instance.
    const optsAgain = await dbModule.getDexieOptions()
    expect(optsAgain).toBe(opts)

    expect(await openDatabaseForStartup()).toEqual({ kind: 'ok' })

    const afterDbs = (await indexedDB.databases()).map((d) => d.name)
    expect(afterDbs).not.toContain('cyweb-embed-db')
    expect(afterDbs).toEqual(beforeDbs)
  })

  it('keeps profileDb in memory across concurrent writes and early delete without touching global IndexedDB', async () => {
    window.history.replaceState(
      {},
      '',
      '/embed/00000000-0000-0000-0000-000000000001',
    )
    vi.resetModules()

    const beforeDbs = (await indexedDB.databases()).map((d) => d.name)
    const deleteSpy = vi.spyOn(indexedDB, 'deleteDatabase')

    const profileDbModule = await import('./profileDb')
    expect(profileDbModule.PROFILE_DB_NAME).toBe('cyweb-embed-profile-db')

    // Calling deleteProfileDb before any read/write must not touch browser IndexedDB.
    await profileDbModule.deleteProfileDb()
    expect(deleteSpy).not.toHaveBeenCalled()

    // Concurrent writes on cold start must share one in-memory IDBFactory instance.
    await Promise.all([
      profileDbModule.putProfileSetting('a', 1),
      profileDbModule.putProfileSetting('b', 2),
    ])

    expect(await profileDbModule.getProfileSetting('a')).toBe(1)
    expect(await profileDbModule.getProfileSetting('b')).toBe(2)

    const afterDbs = (await indexedDB.databases()).map((d) => d.name)
    expect(afterDbs).not.toContain('cyweb-embed-profile-db')
    expect(afterDbs).toEqual(beforeDbs)
    deleteSpy.mockRestore()
  })
})
