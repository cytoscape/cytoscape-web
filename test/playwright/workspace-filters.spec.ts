import { type Page } from '@playwright/test'

import { expect, gotoAndWaitReady, test } from './fixtures'

/**
 * Filters saved in an NDEx workspace (#1162): Save Workspace As, then Open
 * Workspace from NDEx, then the startup that follows. NDEx and its login page
 * are route-mocked: no account is used, and the tokens are made up here.
 */

const NETWORK = 'e2e01162-0000-4000-8000-00000000000a'
const WORKSPACE = 'e2e01162-0000-4000-8000-0000000000ff'

const summary = {
  externalId: NETWORK,
  name: 'Filtered network',
  description: '',
  version: '',
  properties: [],
  hasLayout: true,
  visibility: 'PUBLIC',
  ownerUUID: 'owner',
  owner: 'owner',
  isReadOnly: false,
  isValid: true,
  completed: true,
  isDeleted: false,
  creationTime: '2024-01-01T00:00:00.000Z',
  modificationTime: '2024-01-01T00:00:00.000Z',
  nodeCount: 2,
  edgeCount: 1,
}

const CX2 = [
  { CXVersion: '2.0', hasFragments: false },
  {
    metaData: [
      { name: 'nodes', elementCount: 2 },
      { name: 'edges', elementCount: 1 },
    ],
  },
  {
    nodes: [
      { id: 1, x: 0, y: 0, v: {} },
      { id: 2, x: 100, y: 0, v: {} },
    ],
  },
  { edges: [{ id: 1, s: 1, t: 2, v: {} }] },
  { status: [{ success: true }] },
]

/**
 * The login page signs in at once, and the check for an existing session finds
 * none. Only the dev server makes that check (`startAuthentication.ts`), in an
 * iframe unless third-party cookies are blocked. They are here: Chromium does
 * not let the iframe go from the mocked public address to localhost.
 */
const mockLogin = async (page: Page): Promise<void> => {
  let nonce = ''
  const html = (script: string) => ({
    contentType: 'text/html',
    body: `<script>${script}</script>`,
  })
  await page.route(/\/3p-cookies\/step1\.html/, (route) =>
    route.fulfill(html("parent.postMessage('unsupported', '*')")),
  )
  await page.route(/\/openid-connect\/auth\?/, (route) => {
    const query = new URL(route.request().url()).searchParams
    nonce = query.get('nonce') ?? ''
    const result =
      query.get('prompt') === 'none' ? 'error=login_required' : 'code=e2e'
    const target = `${query.get('redirect_uri')}#state=${query.get('state')}&${result}`
    return route.fulfill(html(`location.replace(${JSON.stringify(target)})`))
  })
  await page.route(/\/openid-connect\/token$/, (route) => {
    const now = Math.floor(Date.now() / 1000)
    const encode = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url')
    const token = `${encode({ alg: 'none' })}.${encode({
      nonce,
      iat: now,
      exp: now + 3600,
      sub: 'e2e',
      name: 'E2E User',
      preferred_username: 'e2e',
      email: 'e2e@example.org',
    })}.e2e`
    return route.fulfill({
      json: { access_token: token, refresh_token: token, id_token: token },
    })
  })
}

/** Returns the workspaces NDEx holds. */
const mockNdex = async (page: Page): Promise<Record<string, any>[]> => {
  const workspaces: Record<string, any>[] = []
  await page.route(/ndexbio\.org\/v\d/, (route) => {
    const request = route.request()
    const url = request.url()
    if (url.includes('workspaces')) {
      if (request.method() !== 'POST') {
        return route.fulfill({ json: workspaces })
      }
      const time = Date.now()
      workspaces.push({
        ...request.postDataJSON(),
        workspaceId: WORKSPACE,
        creationTime: time,
        modificationTime: time,
      })
      return route.fulfill({
        json: { uuid: WORKSPACE, modificationTime: time },
      })
    }
    if (url.includes('batch/network/summary')) {
      return route.fulfill({ json: [summary] })
    }
    if (request.method() === 'GET' && url.includes(NETWORK)) {
      return route.fulfill({ json: url.includes('summary') ? summary : CX2 })
    }
    if (url.includes('/user')) {
      return route.fulfill({ json: { externalId: 'owner', userName: 'e2e' } })
    }
    return route.fulfill({ status: 404, body: '' })
  })
  return workspaces
}

const byId = (page: Page, id: string) => page.locator(`[data-testid="${id}"]`)

/** After a page load that `gotoAndWaitReady` did not start. */
const waitReady = (page: Page) =>
  page.waitForFunction(() => (window as any).__cywebReady === true)

const dataMenu = async (page: Page, item: string): Promise<void> => {
  await byId(page, 'toolbar-data-menu-menu-button').click()
  await page.getByText(item, { exact: true }).click()
}

const newFilter = async (page: Page, name: string): Promise<void> => {
  await byId(page, 'filter-options-button').click()
  await byId(page, 'filter-new-menu-item').click()
  await byId(page, 'filter-name-input').fill(name)
  await byId(page, 'filter-name-confirm-button').click()
}

const filterPicker = (page: Page) =>
  byId(page, 'filter-select').locator('xpath=..').getByRole('combobox')

test('the filters saved in a workspace come back when it is opened', async ({
  page,
}) => {
  await mockLogin(page)
  const workspaces = await mockNdex(page)
  await gotoAndWaitReady(page, `/0/networks/${NETWORK}`)
  // Asked for by the page that the login page sends the browser back to
  const signedIn = page.waitForResponse(/\/openid-connect\/token$/)
  await byId(page, 'login-button').click()
  await signedIn
  await waitReady(page)

  await byId(page, 'network-browser-panel-filter-tab').click()
  await newFilter(page, 'Hubs')
  await byId(page, 'filter-condition-root-add').click()
  await byId(page, 'filter-condition-root-add-degree').click()

  await dataMenu(page, 'Save Workspace As...')
  await byId(page, 'workspace-naming-name-input')
    .locator('input')
    .fill('E2E workspace')
  await byId(page, 'workspace-naming-save-button').click()
  await expect.poll(() => workspaces.length).toBe(1)
  expect(workspaces[0].options.filters).toMatchObject({
    version: 1,
    filters: [
      { filter: { name: 'Default filter' } },
      { displayMode: 'select', filter: { name: 'Hubs' } },
    ],
  })

  // Not in the saved workspace, so opening it removes this one
  await newFilter(page, 'Local only')

  await dataMenu(page, 'Open Workspace from NDEx...')
  await page.getByRole('cell', { name: 'E2E workspace' }).click()
  await byId(page, 'load-workspace-open-button').click()
  await expect(page.getByText(/networks, styles and filters/)).toBeVisible()
  const reloaded = page.waitForEvent('load')
  await byId(page, 'confirmation-dialog-confirm').click()
  await reloaded
  await waitReady(page)

  await byId(page, 'network-browser-panel-filter-tab').click()
  await filterPicker(page).click()
  await expect(page.getByRole('option')).toHaveText(['Default filter', 'Hubs'])
  await page.getByRole('option', { name: 'Hubs' }).click()
  await expect(byId(page, 'filter-condition-0')).toBeVisible()
})
