import { readFile } from 'node:fs/promises'

import type { Page } from '@playwright/test'

import { expect, gotoAndWaitReady, test } from './fixtures'

/**
 * Help › Developer › Export / Import Database Snapshot carry the browser-level
 * settings the Help menu lists (snapshotProfileSettings.ts): the LLM Query
 * options and the App Manager's catalog source. Never an API key.
 */

const LLM_OPTIONS = {
  provider: 'custom',
  baseUrl: 'https://llm.example.org/v1',
  model: 'e2e-model',
}
const SOURCE = { type: 'inline', content: '[]' }
const KEY = 'sk-e2e-must-never-leave'

/** Read or write one row of the profile database's `settings` table. */
const profileSetting = async (
  page: Page,
  key: string,
  value?: unknown,
): Promise<unknown> =>
  await page.evaluate(
    async ([settingKey, settingValue, write]) =>
      await new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open('cyweb-profile-db')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const store = db
            .transaction('settings', write ? 'readwrite' : 'readonly')
            .objectStore('settings')
          const request = write
            ? store.put({ key: settingKey, value: settingValue })
            : store.get(settingKey)
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            db.close()
            resolve(
              write
                ? undefined
                : (request.result as { value?: unknown } | undefined)?.value,
            )
          }
        }
      }),
    [key, value, value !== undefined] as [string, unknown, boolean],
  )

const openDeveloperItem = async (page: Page, name: string): Promise<void> => {
  await page.locator('[data-testid="toolbar-help-menu-menu-button"]').click()
  await page.getByRole('menuitem', { name: 'Developer' }).click()
  await page.getByRole('menuitem', { name }).click()
}

test.describe('Database Snapshot settings', () => {
  test('export carries the LLM Query options and catalog source without the API key, and import restores them', async ({
    page,
  }, testInfo) => {
    await gotoAndWaitReady(page)
    // The row as a user might have hand-edited it, with a key beside it.
    await profileSetting(page, 'llmQueryOptions', {
      ...LLM_OPTIONS,
      apiKey: KEY,
    })
    await profileSetting(page, 'manifestSource', SOURCE)

    // 1. Export through the menu
    const downloading = page.waitForEvent('download')
    await openDeveloperItem(page, 'Export Database Snapshot')
    const download = await downloading
    const file = testInfo.outputPath('snapshot.json')
    await download.saveAs(file)
    const text = await readFile(file, 'utf8')

    // 2. The file has the settings, and no key
    expect(text).not.toContain(KEY)
    const snapshot = JSON.parse(text)
    expect(snapshot.profile.settings).toEqual({
      llmQueryOptions: LLM_OPTIONS,
      manifestSource: SOURCE,
    })

    // 3. Change them, then import the file
    await profileSetting(page, 'llmQueryOptions', {
      provider: 'openai',
      baseUrl: '',
    })
    await profileSetting(page, 'manifestSource', {
      type: 'url',
      url: 'https://apps.example.org/other.json',
    })
    await openDeveloperItem(page, 'Import Database Snapshot...')
    await page.locator('input[type="file"]').setInputFiles(file)
    const reloaded = page.waitForEvent('load')
    await page
      .getByRole('button', { name: 'Import (cannot be undone)' })
      .click()
    await reloaded
    await gotoAndWaitReady(page)

    // 4. The exported values are back, still without the key
    expect(await profileSetting(page, 'llmQueryOptions')).toEqual(LLM_OPTIONS)
    expect(await profileSetting(page, 'manifestSource')).toEqual(SOURCE)
  })
})
