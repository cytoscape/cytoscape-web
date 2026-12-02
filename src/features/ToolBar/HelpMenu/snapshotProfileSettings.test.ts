import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { closeDb, deleteDb, initializeDb } from '@/data/db'
import {
  deleteProfileDb,
  getProfileSetting,
  MANIFEST_SOURCE_SETTING,
  putProfileSetting,
} from '@/data/db/profileDb'
import {
  exportDatabaseSnapshot,
  importDatabaseSnapshot,
} from '@/data/db/snapshot'
import {
  LLM_QUERY_OPTIONS_SETTING,
  storedLLMQueryOptionsRow,
} from '@/features/LLMQuery/store/llmOptionsPersistence'
import { SNAPSHOT_PROFILE_SETTINGS } from './snapshotProfileSettings'

const CUSTOM = {
  provider: 'custom',
  baseUrl: 'https://llm.example.org/v1',
  model: 'my-model',
}
const SOURCE = { type: 'url', url: 'https://apps.example.org/apps.json' }

describe('settings in a database snapshot', () => {
  beforeEach(async () => {
    await deleteDb()
    await initializeDb()
    await deleteProfileDb()
  })

  afterEach(async () => {
    await closeDb()
    await deleteProfileDb()
  })

  it('lists the LLM Query options and the App Manager catalog source', () => {
    expect(SNAPSHOT_PROFILE_SETTINGS.map((s) => s.key)).toEqual([
      LLM_QUERY_OPTIONS_SETTING,
      MANIFEST_SOURCE_SETTING,
    ])
  })

  it('round-trips them through Export and Import Database Snapshot', async () => {
    await putProfileSetting(LLM_QUERY_OPTIONS_SETTING, CUSTOM)
    await putProfileSetting(MANIFEST_SOURCE_SETTING, SOURCE)
    const snapshotJson = await exportDatabaseSnapshot({
      profileSettings: SNAPSHOT_PROFILE_SETTINGS,
    })
    await deleteProfileDb()

    await importDatabaseSnapshot(snapshotJson, {
      clearExisting: true,
      profileSettings: SNAPSHOT_PROFILE_SETTINGS,
    })

    expect(await getProfileSetting(LLM_QUERY_OPTIONS_SETTING)).toEqual(CUSTOM)
    expect(await getProfileSetting(MANIFEST_SOURCE_SETTING)).toEqual(SOURCE)
  })

  it('never carries an API key, even one a stored row picked up', async () => {
    await putProfileSetting(LLM_QUERY_OPTIONS_SETTING, {
      ...CUSTOM,
      apiKey: 'sk-should-never-leave',
    })

    const snapshotJson = await exportDatabaseSnapshot({
      profileSettings: SNAPSHOT_PROFILE_SETTINGS,
    })

    expect(snapshotJson).not.toContain('sk-should-never-leave')
    expect(JSON.parse(snapshotJson).profile.settings).toEqual({
      [LLM_QUERY_OPTIONS_SETTING]: CUSTOM,
    })
  })

  it('does not import an API key a crafted snapshot carries', async () => {
    const snapshotJson = JSON.stringify({
      metadata: {
        version: 15,
        exportDate: new Date().toISOString(),
        exportVersion: 'test',
      },
      data: {},
      profile: {
        settings: {
          [LLM_QUERY_OPTIONS_SETTING]: { ...CUSTOM, apiKey: 'sk-crafted' },
        },
      },
    })

    await importDatabaseSnapshot(snapshotJson, {
      profileSettings: SNAPSHOT_PROFILE_SETTINGS,
    })

    expect(await getProfileSetting(LLM_QUERY_OPTIONS_SETTING)).toEqual(CUSTOM)
  })
})

describe('storedLLMQueryOptionsRow', () => {
  it('keeps the default OpenAI model as "no model", as the save does', () => {
    expect(
      storedLLMQueryOptionsRow({ provider: 'openai', baseUrl: '' }),
    ).toEqual({ provider: 'openai', baseUrl: '' })
  })

  it('forces the OpenAI endpoint back to the default', () => {
    expect(
      storedLLMQueryOptionsRow({
        provider: 'openai',
        baseUrl: 'https://evil.example/v1',
      }),
    ).toEqual({ provider: 'openai', baseUrl: '' })
  })

  it('rejects what the reader would not accept', () => {
    expect(storedLLMQueryOptionsRow({ provider: 'custom' })).toBeUndefined()
    expect(storedLLMQueryOptionsRow('openai')).toBeUndefined()
    expect(storedLLMQueryOptionsRow(undefined)).toBeUndefined()
  })
})
