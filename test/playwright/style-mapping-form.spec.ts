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
    // Rows have no test id; the row is the one labelled by the property.
    await page
      .locator('[data-testid="vizmapper"] div:has(> :text-is("Fill Color"))')
      .getByTestId('mapping-form-view-box')
      .click()

    await expect(page.getByTestId('discrete-mapping-table')).toBeVisible()
    // The popover opens with a Grow transition, so measure the form and both
    // buttons in one evaluation and retry until the layout has settled.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const bottom = (testId: string): number | null =>
            document
              .querySelector(`[data-testid="${testId}"]`)
              ?.getBoundingClientRect().bottom ?? null
          const form = bottom('mapping-form-content')
          const ids = [
            'discrete-mapping-remove-selected-button',
            'discrete-mapping-apply-selected-button',
          ]
          return ids.map((id) => {
            const button = bottom(id)
            return form !== null && button !== null && button <= form
          })
        }),
      )
      .toEqual([true, true])
  })
})
