import fs from 'fs'

import type { Page } from '@playwright/test'

import { expect, gotoAndSeedNetwork, test } from './fixtures'

// #1086: Data ▸ Export ▸ Table to File writes the node or edge table of the
// current network as a CSV or TSV file.

const openExportTableDialog = async (page: Page): Promise<void> => {
  await page.locator('[data-testid="toolbar-data-menu-menu-button"]').click()
  await page.getByRole('menuitem', { name: 'Export' }).click()
  await page.getByText('Table to File...', { exact: true }).click()
  await expect(
    page.locator('[data-testid="export-table-to-file-dialog"]'),
  ).toBeVisible()
}

/** Clicks Export and returns the downloaded file's name and lines. */
const exportTable = async (
  page: Page,
): Promise<{ fileName: string; lines: string[] }> => {
  const downloadPromise = page.waitForEvent('download')
  await page
    .locator('[data-testid="export-table-to-file-confirm-button"]')
    .click()
  const download = await downloadPromise
  const text = fs.readFileSync(await download.path(), 'utf8')
  return { fileName: download.suggestedFilename(), lines: text.split('\r\n') }
}

test.describe('Table Export', () => {
  test.beforeEach(async ({ page }) => {
    // A two-node network: a -> b
    await gotoAndSeedNetwork(page)
  })

  test('exports the node table as a CSV file', async ({ page }) => {
    await openExportTableDialog(page)
    const { fileName, lines } = await exportTable(page)

    expect(fileName).toBe('Test Network node table.csv')
    const header = lines[0].split(',')
    const nameIndex = header.indexOf('name')
    expect(nameIndex).toBeGreaterThanOrEqual(0)
    // One line per node after the header row
    expect(lines.slice(1).map((line) => line.split(',')[nameIndex])).toEqual([
      'a',
      'b',
    ])
    await expect(
      page.locator('[data-testid="export-table-to-file-dialog"]'),
    ).not.toBeVisible()
  })

  test('exports the node table as a TSV file', async ({ page }) => {
    await openExportTableDialog(page)
    await page.getByLabel('TSV (tab-separated)').check()
    const { fileName, lines } = await exportTable(page)

    expect(fileName).toBe('Test Network node table.tsv')
    // The header row and the two nodes
    expect(lines).toHaveLength(3)
    const nameIndex = lines[0].split('\t').indexOf('name')
    expect(nameIndex).toBeGreaterThanOrEqual(0)
    expect(lines.slice(1).map((line) => line.split('\t')[nameIndex])).toEqual([
      'a',
      'b',
    ])
  })

  test('exports only the rows of the selected nodes', async ({ page }) => {
    // Select node b through the public API
    const selected = await page.evaluate(() => {
      const api = (window as unknown as { CyWebApi: any }).CyWebApi
      const id = api.workspace.getCurrentNetworkId().data.networkId as string
      const rows: { id: string; name: string }[] = api.table.getTable(
        id,
        'node',
      ).data.rows
      const b = String(rows.find((row) => row.name === 'b')!.id)
      return api.selection.exclusiveSelect(id, [b], []).success
    })
    expect(selected).toBe(true)

    await openExportTableDialog(page)
    await page.getByLabel('Selected nodes only (1 selected)').check()
    const { lines } = await exportTable(page)

    const nameIndex = lines[0].split(',').indexOf('name')
    expect(lines.slice(1).map((line) => line.split(',')[nameIndex])).toEqual([
      'b',
    ])
  })

  // The seeded edge list has no edge attributes, so the edge table has no
  // columns and there is nothing to write.
  test('does not export a table without columns', async ({ page }) => {
    await openExportTableDialog(page)
    await page.getByLabel('Edges').check()

    await expect(
      page.getByText('The edge table has no columns to export.'),
    ).toBeVisible()
    await expect(
      page.locator('[data-testid="export-table-to-file-confirm-button"]'),
    ).toBeDisabled()
  })
})
