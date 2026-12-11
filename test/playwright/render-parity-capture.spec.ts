import { readFileSync } from 'fs'
import { join } from 'path'

import { expect, test } from './fixtures'
// The capture script's own steps, so this spec proves what
// scripts/render-parity/capture-web.mjs runs.
import {
  exportPng,
  loadFixture,
} from '../../scripts/render-parity/capture-web.mjs'
import { decodePng, parseColor } from '../../scripts/render-parity/diff-png.mjs'

const root = join(__dirname, '../..')
const manifest = JSON.parse(
  readFileSync(join(root, 'test/fixtures/render-parity/manifest.json'), 'utf8'),
)

// One dark background, one white: both must come out opaque.
const CASES = ['zorder-background', 'edge-arrows-curves-bends']

/** The most frequent RGBA value and the share of pixels it covers. */
const dominantColor = (data: Uint8ClampedArray) => {
  const counts = new Map<number, number>()
  for (let i = 0; i < data.length; i += 4) {
    const key =
      ((data[i] << 24) |
        (data[i + 1] << 16) |
        (data[i + 2] << 8) |
        data[i + 3]) >>>
      0
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const [key, count] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a))
  return {
    rgba: [key >>> 24, (key >>> 16) & 255, (key >>> 8) & 255, key & 255],
    share: count / (data.length / 4),
  }
}

test.describe('Render-parity Web capture', () => {
  for (const id of CASES) {
    test(`${id} exports an opaque PNG on the fixture background`, async ({
      page,
    }) => {
      test.setTimeout(90_000)
      const entry = manifest.fixtures.find((f: any) => f.id === id)
      const cxData = JSON.parse(readFileSync(join(root, entry.file), 'utf8'))
      await loadFixture(page, '/', cxData)
      const png = decodePng(await exportPng(page))

      const [r, g, b] = parseColor(entry.background)
      const { rgba, share } = dominantColor(png.data)
      expect(rgba).toEqual([r, g, b, 255])
      // The network was drawn on it.
      expect(share).toBeLessThan(0.98)
    })
  }
})
