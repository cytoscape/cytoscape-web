import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  getProfileSetting: vi.fn(),
  putProfileSetting: vi.fn(),
}))
vi.mock('../../db/profileDb', () => db)

import {
  EXPLORE_ENABLED_SETTING,
  resetExploreSettingsForTesting,
  useExploreSettingsStore,
} from './ExploreSettingsStore'

describe('ExploreSettingsStore', () => {
  beforeEach(() => {
    resetExploreSettingsForTesting()
    db.getProfileSetting.mockReset()
    db.putProfileSetting.mockReset()
    db.putProfileSetting.mockResolvedValue(undefined)
  })

  it('starts off', () => {
    expect(useExploreSettingsStore.getState().enabled).toBe(false)
  })

  it('restores a saved "on"', async () => {
    db.getProfileSetting.mockResolvedValue(true)
    await useExploreSettingsStore.getState().hydrate()
    expect(db.getProfileSetting).toHaveBeenCalledWith(EXPLORE_ENABLED_SETTING)
    expect(useExploreSettingsStore.getState()).toMatchObject({
      enabled: true,
      hydrated: true,
    })
  })

  it.each([['true'], [1], [{ enabled: true }], [undefined], [null]])(
    'treats a stored %j as off',
    async (stored) => {
      db.getProfileSetting.mockResolvedValue(stored)
      await useExploreSettingsStore.getState().hydrate()
      expect(useExploreSettingsStore.getState().enabled).toBe(false)
    },
  )

  it('reads the saved value once', async () => {
    db.getProfileSetting.mockResolvedValue(true)
    await Promise.all([
      useExploreSettingsStore.getState().hydrate(),
      useExploreSettingsStore.getState().hydrate(),
    ])
    expect(db.getProfileSetting).toHaveBeenCalledTimes(1)
  })

  it('saves a change', () => {
    useExploreSettingsStore.getState().setEnabled(true)
    expect(useExploreSettingsStore.getState().enabled).toBe(true)
    expect(db.putProfileSetting).toHaveBeenCalledWith(
      EXPLORE_ENABLED_SETTING,
      true,
    )
  })

  it('keeps a choice made before the saved value is read', async () => {
    let resolve: (v: unknown) => void = () => undefined
    db.getProfileSetting.mockReturnValue(
      new Promise((r) => {
        resolve = r
      }),
    )
    const hydrating = useExploreSettingsStore.getState().hydrate()
    useExploreSettingsStore.getState().setEnabled(true)
    resolve(false)
    await hydrating
    expect(useExploreSettingsStore.getState().enabled).toBe(true)
  })

  it('keeps the choice when saving fails', async () => {
    db.putProfileSetting.mockRejectedValue(new Error('quota'))
    useExploreSettingsStore.getState().setEnabled(true)
    await Promise.resolve()
    expect(useExploreSettingsStore.getState().enabled).toBe(true)
  })
})
