import { expect, gotoAndSeedNetwork, test } from './fixtures'

test.describe('Style mapping form', () => {
  test('names each column option by its column, not its tooltip', async ({
    page,
  }) => {
    // Regression: a Tooltip on each option's text set aria-label to
    // "Data type: <type>", so every option was announced as its data type.
    await gotoAndSeedNetwork(page)
    await page
      .locator('[data-testid="network-browser-panel-style-tab"]')
      .click()
    await page.locator('[data-testid="vizmapper-nodes-tab"]').click()
    // Rows have no test id: the Mapping box is the second box of the row
    // whose label is the property name.
    await page
      .locator(
        '[data-testid="vizmapper"] div:has(> :text-is("Fill Color")) > div',
      )
      .nth(1)
      .click()
    await page.locator('[data-testid="mapping-form-column-select"]').click()
    await expect(
      page.getByRole('option', { name: 'name', exact: true }),
    ).toBeVisible()
    await expect(page.getByRole('option', { name: /^Data type:/ })).toHaveCount(
      0,
    )
  })

  test('discrete form keeps its bulk-action buttons inside the popover', async ({
    page,
  }) => {
    // Regression: the search field added above the fixed-height table pushed
    // the Remove/Apply selected row below the popover's fixed 600px height,
    // where `overflow: hidden` cut it off, leaving only the divider visible.
    // Clipping is not caught by toBeVisible, so compare the boxes.
    await gotoAndSeedNetwork(page)
    await page.evaluate(() => {
      const api = (window as any).CyWebApi
      const id = api.workspace.getCurrentNetworkId().data.networkId as string
      const result = api.visualStyle.createDiscreteMapping(
        id,
        'nodeBackgroundColor',
        'name',
        'string',
        {},
      )
      if (!result.success) throw new Error(JSON.stringify(result))
    })
    await page
      .locator('[data-testid="network-browser-panel-style-tab"]')
      .click()
    await page.locator('[data-testid="vizmapper-nodes-tab"]').click()
    await page
      .locator(
        '[data-testid="vizmapper"] div:has(> :text-is("Fill Color")) > div',
      )
      .nth(1)
      .click()

    const form = page.locator('[data-testid="mapping-form-content"]')
    await expect(
      page.locator('[data-testid="discrete-mapping-table"]'),
    ).toBeVisible()
    const formBox = await form.boundingBox()
    expect(formBox).not.toBeNull()
    for (const name of ['Remove selected', 'Apply to selected']) {
      const box = await form.getByRole('button', { name }).boundingBox()
      expect(box, name).not.toBeNull()
      expect(box!.y + box!.height, name).toBeLessThanOrEqual(
        formBox!.y + formBox!.height,
      )
    }
  })
})
