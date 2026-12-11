import path from 'path'

import {
  expect,
  getWorkspaceNetworkCount,
  gotoAndWaitReady,
  test,
} from './fixtures'
import type { Page } from '@playwright/test'

// The ANNOTATIONS tab adds, edits, duplicates and deletes annotations on its
// own: Add enters the floating toolbar's create mode, Edit opens the canvas
// properties editor, and the row menu duplicates and deletes.

const PLAIN_CX2 = path.resolve(
  __dirname,
  '../fixtures/cx2/valid/small-network.valid.cx2',
)

const importNetworkFile = async (page: Page, file: string): Promise<void> => {
  await page.locator('[data-testid="toolbar-data-menu-menu-button"]').click()
  await page.getByRole('menuitem', { name: 'Import' }).click()
  const fromFileItem = page.getByRole('menuitem', {
    name: 'Network from File...',
  })
  await expect(fromFileItem).toBeVisible()
  await fromFileItem.click()
  await page
    .locator('[data-testid="file-upload-dropzone"] input[type="file"]')
    .setInputFiles(file)
}

/** The current network's annotations: uuid, type and name. */
const annotations = (
  page: Page,
): Promise<{ uuid: string; type: string; name: unknown }[]> =>
  page.evaluate(() => {
    const api = (window as unknown as { CyWebApi: any }).CyWebApi
    const current = api.workspace.getCurrentNetworkId()
    if (!current.success) return []
    const listed = api.annotation.listAnnotations(current.data.networkId)
    return listed.success
      ? listed.data.map((a: any) => ({
          uuid: a.uuid,
          type: a.type,
          name: a.fields['name'],
        }))
      : []
  })

test.describe('Annotation panel', () => {
  test('adds, edits, duplicates and deletes an annotation from the ANNOTATIONS tab, one undo step each', async ({
    page,
  }) => {
    test.setTimeout(90000)

    await gotoAndWaitReady(page)
    await importNetworkFile(page, PLAIN_CX2)
    await expect
      .poll(() => getWorkspaceNetworkCount(page), { timeout: 30000 })
      .toBe(1)
    await expect
      .poll(() => page.locator('#cy-container canvas').count(), {
        timeout: 30000,
      })
      .toBeGreaterThanOrEqual(6)

    await page
      .locator('[data-testid="network-browser-panel-annotations-tab"]')
      .click()
    const panel = page.locator('[data-testid="annotation-panel"]')
    await expect(panel).toContainText('This network has no annotations.')

    // Add: the panel's menu enters create mode; a canvas click places it.
    await panel.locator('[data-testid="annotation-panel-add-button"]').click()
    await page.locator('[data-testid="annotation-panel-add-Shape"]').click()
    // The closing menu's backdrop would take the canvas click.
    await expect(
      page.locator('[data-testid="annotation-panel-add-menu"]'),
    ).toBeHidden()
    await expect(
      page.locator('[data-testid="annotation-create-hint"]'),
    ).toBeVisible()
    const box = await page
      .locator('#cy-container')
      .boundingBox({ timeout: 10000 })
    if (box === null) throw new Error('no renderer on screen')
    await page.mouse.click(box.x + 40, box.y + box.height * 0.45)
    await expect
      .poll(async () => (await annotations(page)).map((a) => a.type), {
        timeout: 10000,
      })
      .toEqual(['Shape'])
    const [{ uuid }] = await annotations(page)
    const row = panel.locator(`[data-testid="annotation-row-${uuid}"]`)
    await expect(row).toBeVisible()
    await expect(row).toHaveAttribute('aria-selected', 'true')

    // Edit: the toolbar button reopens the properties editor.
    const properties = page.locator('[data-testid="annotation-properties"]')
    await page.locator('[data-testid="annotation-properties-close"]').click()
    await expect(properties).toBeHidden()
    await panel.locator('[data-testid="annotation-edit"]').click()
    await expect(properties).toBeVisible()
    const name = page.locator('[data-testid="annotation-prop-name"]')
    await name.fill('Box')
    await name.press('Enter')
    await expect
      .poll(async () => (await annotations(page))[0].name, { timeout: 5000 })
      .toBe('Box')
    await expect(row).toHaveText('Box')
    await page.locator('[data-testid="annotation-properties-close"]').click()

    // Duplicate, then Delete, from the row menu.
    await row.click({ button: 'right' })
    await page.locator('[data-testid="annotation-row-menu-duplicate"]').click()
    await expect
      .poll(async () => (await annotations(page)).length, { timeout: 5000 })
      .toBe(2)
    await expect(panel.locator('[role="treeitem"]')).toHaveCount(2)

    await row.click({ button: 'right' })
    await page.locator('[data-testid="annotation-row-menu-delete"]').click()
    await expect
      .poll(async () => (await annotations(page)).map((a) => a.uuid), {
        timeout: 5000,
      })
      .not.toContain(uuid)
    await expect(panel.locator('[role="treeitem"]')).toHaveCount(1)

    // Undo takes back the delete alone, then the duplicate alone.
    const undo = async (): Promise<void> => {
      await page
        .locator('[data-testid="toolbar-edit-menu-menu-button"]')
        .click()
      await page.getByRole('menuitem', { name: 'Undo' }).click()
    }
    await undo()
    await expect
      .poll(async () => (await annotations(page)).length, { timeout: 5000 })
      .toBe(2)
    await undo()
    await expect
      .poll(async () => (await annotations(page)).length, { timeout: 5000 })
      .toBe(1)
    await expect(row).toBeVisible()
  })
})
