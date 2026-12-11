import { readFileSync } from 'fs'
import { join } from 'path'

import { expect, test } from './fixtures'
import {
  exportPng,
  loadFixture,
} from '../../scripts/render-parity/capture-web.mjs'
import {
  diffFixture,
  evaluateFixture,
  loadThresholds,
} from '../../scripts/render-parity/check-parity.mjs'
import { encodePng } from '../../scripts/render-parity/diff-png.mjs'

// Offline parity check: each fixture's Web render against the committed
// Cytoscape Desktop baseline PNG. Needs no Cytoscape Desktop. The limits in
// thresholds.json are measured in Chromium at the manifest viewport, so the
// spec pins both.

const root = join(__dirname, '../..')
const manifest = JSON.parse(
  readFileSync(join(root, 'test/fixtures/render-parity/manifest.json'), 'utf8'),
)
const thresholds = loadThresholds()

test.use({ viewport: manifest.viewport, deviceScaleFactor: 1 })

test.describe('Render parity: Web against Desktop baselines', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'thresholds.json is measured in Chromium',
  )

  for (const entry of manifest.fixtures) {
    test(`${entry.id} stays within its parity limits`, async ({
      page,
    }, testInfo) => {
      test.setTimeout(90_000)
      const cxData = JSON.parse(readFileSync(join(root, entry.file), 'utf8'))
      await loadFixture(page, '/', cxData)
      const webPng = await exportPng(page)

      const result = diffFixture(entry, webPng)
      const failures = evaluateFixture(
        result.summary,
        thresholds.fixtures[entry.id]?.limits,
      )
      if (failures.length > 0) {
        await testInfo.attach('web.png', {
          body: webPng,
          contentType: 'image/png',
        })
        await testInfo.attach('side-by-side.png', {
          body: encodePng(result.sideBySide),
          contentType: 'image/png',
        })
        await testInfo.attach('diff.png', {
          body: encodePng(result.heatmap),
          contentType: 'image/png',
        })
        await testInfo.attach('summary.json', {
          body: JSON.stringify(result.summary, null, 2),
          contentType: 'application/json',
        })
      }
      expect(failures, `${entry.id}: Desktop-vs-Web scores`).toEqual([])
    })
  }
})
