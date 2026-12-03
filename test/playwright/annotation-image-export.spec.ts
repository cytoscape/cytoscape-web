import { readFile } from 'fs/promises'

import { expect, gotoAndSeedNetwork, test } from './fixtures'
import type { Page } from '@playwright/test'

// Annotation design decision 9: PNG, SVG and PDF exports include the
// network's annotations. They dropped them before: every export path draws
// only `renderer.drawElements`, and the full-network frame covered the nodes
// alone.

const MARKER_TEXT = 'Export marker'

/** A red square far below and right of the seeded nodes, and a text label. */
const addAnnotations = async (page: Page): Promise<void> => {
  const result = await page.evaluate((text) => {
    const api = (window as any).CyWebApi
    const current = api.workspace.getCurrentNetworkId()
    if (!current.success) return current
    return api.annotation.addAnnotations(current.data.networkId, [
      {
        type: 'Shape',
        canvas: 'background',
        fields: {
          name: 'Square',
          x: 2000,
          y: 2000,
          z: 0,
          width: 200,
          height: 200,
          shapeType: 'RECTANGLE',
          fillColor: '#FF0000',
          fillOpacity: 100,
          edgeThickness: 0,
        },
      },
      {
        type: 'Text',
        canvas: 'foreground',
        fields: {
          name: 'Marker',
          x: 0,
          y: 0,
          z: 0,
          text,
          fontSize: 12,
          fontFamily: 'Arial',
        },
      },
    ])
  }, MARKER_TEXT)
  expect(result.success, JSON.stringify(result)).toBe(true)
}

/** Opens Data > Export > Network to Image, picks `type`, returns the file. */
const exportImage = async (
  page: Page,
  type: 'PNG' | 'SVG' | 'PDF',
): Promise<Buffer> => {
  await page.getByTestId('toolbar-data-menu-menu-button').click()
  await page.getByRole('menuitem', { name: 'Export' }).click()
  await page.getByText('Network to Image...', { exact: true }).click()
  const dialog = page.getByTestId('export-network-to-image-dialog')
  await expect(dialog).toBeVisible()
  await dialog
    .getByTestId('export-network-to-image-file-type-select')
    .getByRole('combobox')
    .click()
  await page.getByRole('option', { name: type, exact: true }).click()
  const downloading = page.waitForEvent('download')
  await page.getByTestId('export-network-to-image-confirm-button').click()
  const download = await downloading
  return readFile(await download.path())
}

test.describe('Annotations in image exports', () => {
  test.beforeEach(async ({ page }) => {
    await gotoAndSeedNetwork(page)
    await addAnnotations(page)
  })

  test('PNG frames and draws an annotation outside the nodes', async ({
    page,
  }) => {
    const png = await exportImage(page, 'PNG')
    // The square ends the frame, so the bottom-right pixel is red.
    const pixel = await page.evaluate(async (base64) => {
      const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob()
      const bitmap = await createImageBitmap(blob)
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(bitmap, 0, 0)
      return Array.from(
        ctx.getImageData(bitmap.width - 2, bitmap.height - 2, 1, 1).data,
      )
    }, png.toString('base64'))
    expect(pixel[0]).toBeGreaterThan(200)
    expect(pixel[1]).toBeLessThan(60)
    expect(pixel[3]).toBeGreaterThan(200)
  })

  test('SVG contains the annotation text and shape', async ({ page }) => {
    const svg = (await exportImage(page, 'SVG')).toString('utf8')
    expect(svg).toContain(MARKER_TEXT)
    expect(svg).toMatch(/fill="(rgba?\(255, ?0, ?0|#ff0000)/i)
  })

  // Smoke check: the PDF recorder lacks measureText() and the drawing is
  // compressed, so this only proves the annotated export still completes.
  test('PDF export completes with annotations', async ({ page }) => {
    const pdf = await exportImage(page, 'PDF')
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
  })
})
