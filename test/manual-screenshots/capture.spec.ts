import fs from 'node:fs'
import path from 'node:path'

import { expect, type Locator, type Page } from '@playwright/test'

import {
  SCREENSHOT_RECIPES,
  SCREENSHOT_SEQUENCES,
  type ScreenshotStep,
  type ScreenshotTarget,
  screenshotPath,
  sequenceFramePath,
} from '../../src/features/Manual/screenshots/recipes'
import { gotoAndWaitReady, test } from '../playwright/fixtures'

/**
 * Captures the manual's screenshots from the running app (one test per
 * recipe, and one per step sequence, in
 * src/features/Manual/screenshots/recipes.ts). Not part of the e2e
 * suite: run it with `node scripts/capture-manual-screenshots.mjs [id…]`.
 *
 * Every capture uses the same conditions so a rerun changes an image only
 * when the app changed: fixed viewport, device scale 1, light theme, reduced
 * motion, animations stopped, caret hidden, cookie banner answered and
 * onboarding suppressed (the `test` fixture).
 */

// COOKIE_CONSENT_NAME in src/data/analytics/trackEvent.ts. That module imports
// through the `@/` alias, which this spec cannot resolve, so the name is
// repeated here.
const COOKIE_NAME = 'cytoscapeWebCookieConsent'

const ROOT = path.resolve(__dirname, '../..')
const OUT_DIR = path.join(ROOT, 'public')

const locate = (page: Page, target: ScreenshotTarget): Locator => {
  if ('testid' in target) {
    return page.locator(`[data-testid="${target.testid}"]`).first()
  }
  if ('selector' in target) {
    return page.locator(target.selector).first()
  }
  if ('label' in target) {
    return page.getByLabel(target.label, { exact: true }).first()
  }
  if ('role' in target) {
    return page
      .getByRole(target.role as Parameters<Page['getByRole']>[0], {
        name: target.name,
        // An open list or popover marks the dialog under it aria-hidden; a
        // capture still crops to that dialog.
        includeHidden: true,
      })
      .first()
  }
  return page.getByText(target.text).first()
}

const runStep = async (page: Page, step: ScreenshotStep): Promise<void> => {
  if ('importNetwork' in step) {
    await page.locator('[data-testid="toolbar-data-menu-menu-button"]').click()
    await page.getByRole('menuitem', { name: 'Import' }).click()
    await page.getByRole('menuitem', { name: 'Network from File...' }).click()
    await page
      .locator('[data-testid="file-upload-dropzone"] input[type="file"]')
      .setInputFiles(path.join(ROOT, step.importNetwork))
    await expect(page.getByText(step.expectText).first()).toBeVisible({
      timeout: 30_000,
    })
    await expect(
      page.locator('[data-testid="cyjs-renderer"] canvas').first(),
    ).toBeVisible({ timeout: 30_000 })
    // The automatic layout and fit animate after the first paint.
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(1500)
    return
  }
  if ('upload' in step) {
    await locate(page, step.into)
      .locator('input[type="file"]')
      .setInputFiles(path.join(ROOT, step.upload))
    return
  }
  if ('click' in step) {
    await locate(page, step.click).click({
      position: step.position,
      modifiers: step.modifiers === undefined ? undefined : [...step.modifiers],
      button: step.button,
      clickCount: step.clickCount,
    })
    return
  }
  if ('drag' in step) {
    const box = await locate(page, step.drag).boundingBox()
    if (box === null) throw new Error(`No box for ${JSON.stringify(step)}`)
    const modifiers = step.modifiers ?? []
    for (const key of modifiers) await page.keyboard.down(key)
    await page.mouse.move(box.x + step.from.x, box.y + step.from.y)
    await page.mouse.down()
    // In steps, so the editor sees a drag rather than a jump.
    await page.mouse.move(box.x + step.to.x, box.y + step.to.y, { steps: 10 })
    await page.mouse.up()
    for (const key of modifiers) await page.keyboard.up(key)
    return
  }
  if ('hover' in step) {
    await locate(page, step.hover).hover()
    return
  }
  if ('mockNdexNetwork' in step) {
    const { uuid, name, file } = step.mockNdexNetwork
    const cx2Body = fs.readFileSync(path.join(ROOT, file), 'utf8')
    const summary = {
      externalId: uuid,
      name,
      description: '',
      version: '',
      properties: [],
      hasLayout: true,
      visibility: 'PUBLIC',
      ownerUUID: 'manual',
      owner: 'manual',
      isReadOnly: false,
      isValid: true,
      completed: true,
      isDeleted: false,
      creationTime: '2024-01-01T00:00:00.000Z',
      modificationTime: '2024-01-01T00:00:00.000Z',
      cx2FileSize: Buffer.byteLength(cx2Body, 'utf8'),
      nodeCount: 330,
      edgeCount: 359,
    }
    await page.route(/ndexbio\.org/, async (route) => {
      const url = route.request().url()
      if (url.includes('batch/network/summary')) {
        return route.fulfill({ json: [summary] })
      }
      if (url.includes(`networks/${uuid}`)) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: cx2Body,
        })
      }
      return route.fulfill({ status: 404, body: '' })
    })
    return
  }
  if ('goto' in step) {
    await page.goto(step.goto)
    await expect(locate(page, step.waitFor)).toBeVisible({ timeout: 30_000 })
    await expect(
      page.locator('[data-testid="cyjs-renderer"] canvas').first(),
    ).toBeVisible({ timeout: 30_000 })
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(1000)
    return
  }
  if ('inFrame' in step) {
    const frame = page.frameLocator(`[data-testid="${step.inFrame}"]`)
    const target = step.waitFor
    const frameLocator =
      'testid' in target
        ? frame.locator(`[data-testid="${target.testid}"]`).first()
        : 'selector' in target
          ? frame.locator(target.selector).first()
          : 'label' in target
            ? frame.getByLabel(target.label, { exact: true }).first()
            : 'role' in target
              ? frame
                  .getByRole(target.role as Parameters<Page['getByRole']>[0], {
                    name: target.name,
                    includeHidden: true,
                  })
                  .first()
              : frame.getByText(target.text).first()
    await expect(frameLocator).toBeVisible({ timeout: 30_000 })
    await expect(
      frame.locator('[data-testid="cyjs-renderer"] canvas').first(),
    ).toBeVisible({ timeout: 30_000 })
    return
  }
  if ('waitFor' in step) {
    await expect(locate(page, step.waitFor)).toBeVisible({ timeout: 30_000 })
    return
  }
  if ('fill' in step) {
    await locate(page, step.fill).fill(step.text)
    return
  }
  if ('wait' in step) {
    await page.waitForTimeout(step.wait)
    return
  }
  if ('selectNodes' in step) {
    await page.evaluate(async (nodeIds) => {
      type Result<T> = { success: boolean; data?: T }
      const api = (
        window as unknown as {
          CyWebApi: {
            workspace: {
              getCurrentNetworkId: () => Result<{ networkId: string }>
            }
            selection: {
              exclusiveSelect: (
                networkId: string,
                nodeIds: string[],
                edgeIds: string[],
              ) => Result<unknown>
            }
          }
        }
      ).CyWebApi
      const current = api.workspace.getCurrentNetworkId()
      if (!current.success || current.data === undefined) {
        throw new Error('No current network to select in')
      }
      const result = api.selection.exclusiveSelect(
        current.data.networkId,
        [...nodeIds],
        [],
      )
      if (!result.success) throw new Error('Selection failed')
    }, step.selectNodes)
    // What the selection opens may load data over the network and lay it out.
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(3000)
    return
  }
  await page.keyboard.press(step.press)
}

const HIGHLIGHT_ID = 'manual-capture-highlight'

/**
 * Draws a ring around the union of `targets` for the next capture. A fixed
 * overlay above every dialog and popover; it never takes pointer events.
 * The ring stays inside the viewport, so a target at the window's edge (the
 * side panel) keeps all four sides of it.
 */
const drawHighlight = async (
  page: Page,
  targets: readonly ScreenshotTarget[],
): Promise<void> => {
  const boxes = []
  for (const target of targets) {
    const box = await locate(page, target).boundingBox()
    if (box === null) throw new Error(`No box for ${JSON.stringify(target)}`)
    boxes.push(box)
  }
  const pad = 5
  const viewport = page.viewportSize() ?? {
    width: Infinity,
    height: Infinity,
  }
  const left = Math.max(Math.min(...boxes.map((b) => b.x)) - pad, 0)
  const top = Math.max(Math.min(...boxes.map((b) => b.y)) - pad, 0)
  const right = Math.min(
    Math.max(...boxes.map((b) => b.x + b.width)) + pad,
    viewport.width,
  )
  const bottom = Math.min(
    Math.max(...boxes.map((b) => b.y + b.height)) + pad,
    viewport.height,
  )
  await page.evaluate(
    ({ id, rect }) => {
      const ring = document.createElement('div')
      ring.id = id
      Object.assign(ring.style, {
        position: 'fixed',
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.right - rect.left}px`,
        height: `${rect.bottom - rect.top}px`,
        border: '3px solid #e8590c',
        borderRadius: '6px',
        boxShadow: '0 0 0 2px #ffffff, 0 0 12px 2px rgba(232, 89, 12, 0.45)',
        boxSizing: 'border-box',
        pointerEvents: 'none',
        zIndex: '2147483647',
      })
      document.body.appendChild(ring)
    },
    { id: HIGHLIGHT_ID, rect: { left, top, right, bottom } },
  )
}

const clearHighlight = async (page: Page): Promise<void> => {
  await page.evaluate(
    (id) => document.getElementById(id)?.remove(),
    HIGHLIGHT_ID,
  )
}

const CAPTURE_OPTIONS = { animations: 'disabled', caret: 'hide' } as const

test.use({
  colorScheme: 'light',
  contextOptions: { reducedMotion: 'reduce' },
  deviceScaleFactor: 1,
})

for (const recipe of SCREENSHOT_RECIPES) {
  test(recipe.id, async ({ page, context, baseURL }) => {
    await page.setViewportSize(recipe.viewport)
    await context.addCookies([
      {
        name: COOKIE_NAME,
        value: 'true',
        url: baseURL ?? 'http://localhost',
      },
    ])
    await gotoAndWaitReady(page)

    for (const step of recipe.steps) {
      await runStep(page, step)
    }
    // As in a sequence frame: no tooltip under the pointer.
    await page.mouse.move(recipe.viewport.width - 1, recipe.viewport.height - 1)
    // Let menus and dialogs finish opening before the capture.
    await page.waitForTimeout(500)
    if (recipe.highlight !== undefined) {
      await drawHighlight(page, recipe.highlight)
    }

    const file = path.join(OUT_DIR, screenshotPath(recipe.id))
    const options = { ...CAPTURE_OPTIONS, path: file }
    if (recipe.clip !== undefined) {
      await page.screenshot({ ...options, clip: recipe.clip })
    } else if (recipe.capture === undefined) {
      await page.screenshot(options)
    } else {
      await locate(page, recipe.capture).screenshot(options)
    }
  })
}

for (const sequence of SCREENSHOT_SEQUENCES) {
  test(sequence.id, async ({ page, context, baseURL }) => {
    await page.setViewportSize(sequence.viewport)
    await context.addCookies([
      {
        name: COOKIE_NAME,
        value: 'true',
        url: baseURL ?? 'http://localhost',
      },
    ])
    await gotoAndWaitReady(page)

    for (const frame of sequence.frames) {
      for (const step of frame.steps) {
        await runStep(page, step)
      }
      await page.waitForTimeout(500)
      // A focus ring left by the last click or key is not part of the step.
      // A tooltip under the pointer is not part of the step either: park the
      // pointer in the bottom-right corner.
      await page.mouse.move(
        sequence.viewport.width - 1,
        sequence.viewport.height - 1,
      )
      // An open menu closes when its item loses focus, and a rename or text
      // field commits and closes, so keep those focused.
      await page.evaluate(() => {
        const active = document.activeElement
        if (
          active instanceof HTMLElement &&
          active.closest('[role="menu"]') === null &&
          active.tagName !== 'INPUT' &&
          active.tagName !== 'TEXTAREA'
        ) {
          active.blur()
        }
      })
      if (frame.highlight !== undefined) {
        await drawHighlight(page, frame.highlight)
      }
      const options = {
        ...CAPTURE_OPTIONS,
        path: path.join(OUT_DIR, sequenceFramePath(sequence.id, frame.id)),
      }
      if (frame.capture === undefined) {
        await page.screenshot(options)
      } else {
        await locate(page, frame.capture).screenshot(options)
      }
      await clearHighlight(page)
    }
  })
}
