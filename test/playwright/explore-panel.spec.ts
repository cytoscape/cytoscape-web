import fs from 'fs'
import path from 'path'

import type { Page } from '@playwright/test'

import { expect, gotoAndWaitReady, test } from './fixtures'

// The experimental Explore tab (src/features/Explore), end to end with a
// preset chart: no LLM is involved, so nothing here leaves the browser. The
// LLM path is covered by unit tests with a mocked stream.
//
// small-network.valid.cx2 has 20 nodes with `score` 0..1.9, so the histogram
// preset's threshold starts at the midpoint, 0.95, and 10 nodes are >= it.

const CX2_FIXTURE = path.resolve(
  __dirname,
  '../fixtures/cx2/valid/small-network.valid.cx2',
)
const IMPORT_URL = 'https://fixtures.invalid/explore-net.cx2'
const EXPLORE_TAB = 'side-panel-tab-button-__builtin__::right-panel::explore'

type ApiWindow = { CyWebApi?: any }

const selectedNodeCount = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const api = (window as unknown as ApiWindow).CyWebApi
    const id = api.workspace.getCurrentNetworkId().data.networkId
    return api.selection.getSelection(id).data.selectedNodes.length as number
  })

const turnOnExplore = async (page: Page): Promise<void> => {
  // The consent banner overlays the bottom of the window, where the chart's
  // buttons end up
  const decline = page.locator('[data-testid="cookie-consent-decline-button"]')
  if (await decline.isVisible()) await decline.click()
  await page
    .locator('[data-testid="toolbar-analysis-menu-menu-button"]')
    .click()
  await page.locator('[data-testid="analysis-menu-explore"]').click()
  await expect(page.locator('[data-testid="explore-panel"]')).toBeVisible({
    timeout: 15_000,
  })
}

test.describe('Explore tab', () => {
  test.beforeEach(async ({ page }) => {
    const cx2 = fs.readFileSync(CX2_FIXTURE, 'utf8')
    await page.route(IMPORT_URL, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: {
          'access-control-allow-origin': '*',
          'content-length': String(Buffer.byteLength(cx2)),
        },
        body: route.request().method() === 'HEAD' ? undefined : cx2,
      }),
    )
    await gotoAndWaitReady(page, `/?import=${encodeURIComponent(IMPORT_URL)}`)
    await expect(page.locator('[data-testid="workspace-editor"]')).toBeVisible()
  })

  test('is off until turned on from the Analysis menu', async ({ page }) => {
    await expect(page.getByTestId(EXPLORE_TAB)).toHaveCount(0)
    await turnOnExplore(page)
    await expect(page.getByTestId(EXPLORE_TAB)).toBeVisible()
  })

  test('a histogram preset selects nodes and saves a filter', async ({
    page,
  }) => {
    await turnOnExplore(page)
    const panel = page.locator('[data-testid="explore-panel"]')

    await panel.getByRole('combobox', { name: 'Column' }).click()
    await page.getByRole('option', { name: /^score/ }).click()
    await panel.locator('[data-testid="explore-create-chart"]').click()

    const card = panel.locator('[data-testid="explore-result-card"]')
    await expect(
      card.locator('[data-testid="explore-histogram"]'),
    ).toBeVisible()
    // A vertical line has no width, which Playwright reports as hidden
    await expect(
      card.locator('[data-testid="explore-threshold-line"]'),
    ).toHaveCount(1)

    await card.locator('[data-testid="explore-select-button"]').click()
    await expect(
      card.locator('[data-testid="explore-action-result"]').first(),
    ).toHaveText('Selected 10 nodes')
    await expect.poll(() => selectedNodeCount(page)).toBe(10)

    await card.locator('[data-testid="explore-filter-button"]').click()
    await expect(card.getByText(/Created filter/)).toBeVisible()
    // The FILTER tab shows the new filter, with its condition on `score`
    await expect(page.locator('[data-testid="filter-tab"]')).toBeVisible()
    await expect(page.locator('[data-testid="filter-header"]')).toContainText(
      'score ≥ threshold',
    )
  })

  test('stays on after a reload', async ({ page }) => {
    await turnOnExplore(page)
    // Reload the network's own URL; `?right=open` opens the right pane during
    // boot (the cookie banner covers its open button in a fresh profile)
    const url = new URL(page.url())
    await gotoAndWaitReady(page, `${url.pathname}?right=open`)
    await expect(page.getByTestId(EXPLORE_TAB)).toBeVisible({ timeout: 15_000 })
  })
})
