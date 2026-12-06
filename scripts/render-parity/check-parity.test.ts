// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { pngSize } from './capture-desktop.mjs'
import {
  BASELINE_DIR,
  deriveLimits,
  evaluateFixture,
  loadBaselines,
  loadThresholds,
  parseParityArgs,
  THRESHOLDS_PATH,
  validateBaselines,
  validateThresholds,
} from './check-parity.mjs'
import { createImage, encodePng, parseColor } from './diff-png.mjs'
import { diffFixture, inkRatio } from './check-parity.mjs'
import { loadManifest } from './fixtures.mjs'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

const manifest = loadManifest()
const baselines = loadBaselines()
const thresholds = loadThresholds()

describe('committed Desktop baselines', () => {
  it('match the manifest: ids, files, fixture hashes and PNG sizes', () => {
    expect(validateBaselines(baselines, manifest)).toEqual([])
  })

  it('cover all 18 fixtures from Desktop 3.10.x', () => {
    expect(baselines.fixtures).toHaveLength(18)
    expect(baselines.cyrest.cytoscapeVersion).toMatch(/^3\.10\./)
  })

  it('commit one PNG per fixture at the export height', () => {
    for (const record of baselines.fixtures) {
      const file = join(BASELINE_DIR, record.png)
      expect(existsSync(file), record.png).toBe(true)
      expect(pngSize(readFileSync(file)).height, record.png).toBe(
        baselines.exportHeight,
      )
    }
  })

  it('carry no private ids or paths', () => {
    const text = readFileSync(join(BASELINE_DIR, 'baselines.json'), 'utf8')
    expect(text).not.toMatch(UUID)
    expect(text).not.toMatch(/ndexbio|\/Users\/|\/home\/|\.agents/i)
  })
})

describe('committed thresholds', () => {
  it('match the manifest: one complete record per fixture', () => {
    expect(validateThresholds(thresholds, manifest)).toEqual([])
  })

  it('derive every limit from its measurement and the margins', () => {
    for (const [id, record] of Object.entries<any>(thresholds.fixtures)) {
      expect(record.limits, id).toEqual(
        deriveLimits(record.measured, thresholds.margins),
      )
    }
  })

  it('pass their own measurements', () => {
    for (const [id, record] of Object.entries<any>(thresholds.fixtures)) {
      expect(evaluateFixture(record.measured, record.limits), id).toEqual([])
    }
  })

  it('carry no private ids or paths', () => {
    const text = readFileSync(THRESHOLDS_PATH, 'utf8')
    expect(text).not.toMatch(UUID)
    expect(text).not.toMatch(/ndexbio|\/Users\/|\/home\/|\.agents/i)
  })
})

describe('validateThresholds', () => {
  const margins = {
    ssim: 0.03,
    pixelDiffRatio: 0.02,
    inkIoU: 0.05,
    webInkRatio: 0.2,
  }
  const valid = () => ({
    margins: { ...margins },
    fixtures: Object.fromEntries(
      manifest.fixtures.map((f: any) => {
        const measured = {
          ssim: 0.9,
          pixelDiffRatio: 0.05,
          inkIoU: 0.8,
          webInkRatio: 0.1,
        }
        return [f.id, { measured, limits: deriveLimits(measured, margins) }]
      }),
    ),
  })

  it('accepts a complete file', () => {
    expect(validateThresholds(valid(), manifest)).toEqual([])
  })

  it('reports a missing fixture and an unknown one', () => {
    const t = valid()
    delete t.fixtures.charts
    t.fixtures.stale = t.fixtures.mappings
    expect(validateThresholds(t, manifest)).toEqual([
      'charts: no thresholds',
      'stale: not in the manifest',
    ])
  })

  it('reports an out-of-range metric and a missing limit', () => {
    const t = valid()
    t.fixtures.charts.measured.ssim = 1.2
    delete (t.fixtures.mappings.limits as any).minInkIoU
    const errors = validateThresholds(t, manifest)
    expect(errors).toContain('charts: measured.ssim must be in [0, 1]')
    expect(errors).toContain('mappings: limits.minInkIoU must be in [0, 1]')
  })

  it('reports an empty baselineDefect', () => {
    const t: any = valid()
    t.fixtures.charts.baselineDefect = ' '
    expect(validateThresholds(t, manifest)).toEqual([
      'charts: baselineDefect must be a non-empty string',
    ])
  })

  it('reports missing margins', () => {
    const t: any = valid()
    delete t.margins
    expect(validateThresholds(t, manifest)).toContain(
      'margins.ssim must be in [0, 1]',
    )
  })
})

describe('validateBaselines', () => {
  it('reports a missing fixture, a stale hash and a missing PNG', () => {
    const copy = structuredClone(baselines)
    copy.fixtures = copy.fixtures.filter((f: any) => f.id !== 'charts')
    copy.fixtures.find((f: any) => f.id === 'mappings').fixtureSha256 = 'x'
    copy.fixtures.find((f: any) => f.id === 'placement').png = 'gone.png'
    const errors = validateBaselines(copy, manifest)
    expect(errors).toContain('charts: no baseline')
    expect(errors).toContain(
      'mappings: fixture changed since the baseline was captured',
    )
    expect(errors).toContain('placement: gone.png is missing')
  })
})

describe('deriveLimits', () => {
  it('loosens each metric by its margin, clamped to [0, 1]', () => {
    const margins = {
      ssim: 0.03,
      pixelDiffRatio: 0.02,
      inkIoU: 0.05,
      webInkRatio: 0.2,
    }
    expect(
      deriveLimits(
        { ssim: 0.91, pixelDiffRatio: 0.04, inkIoU: 0.8, webInkRatio: 0.05 },
        margins,
      ),
    ).toEqual({
      minSsim: 0.88,
      maxPixelDiffRatio: 0.06,
      minInkIoU: 0.75,
      minWebInkRatio: 0.04,
    })
    expect(
      deriveLimits(
        { ssim: 0.01, pixelDiffRatio: 0.99, inkIoU: 0.02, webInkRatio: 0 },
        margins,
      ),
    ).toEqual({
      minSsim: 0,
      maxPixelDiffRatio: 1,
      minInkIoU: 0,
      minWebInkRatio: 0,
    })
  })
})

describe('evaluateFixture', () => {
  const limits = {
    minSsim: 0.88,
    maxPixelDiffRatio: 0.06,
    minInkIoU: 0.75,
    minWebInkRatio: 0.04,
  }

  it('passes a summary inside the limits, boundaries included', () => {
    expect(
      evaluateFixture(
        { ssim: 0.88, pixelDiffRatio: 0.06, inkIoU: 0.75, webInkRatio: 0.04 },
        limits,
      ),
    ).toEqual([])
  })

  it('names each metric outside its limit', () => {
    expect(
      evaluateFixture(
        { ssim: 0.5, pixelDiffRatio: 0.2, inkIoU: 0.3, webInkRatio: 0.01 },
        limits,
      ),
    ).toEqual([
      'ssim 0.5 < 0.88',
      'pixelDiffRatio 0.2 > 0.06',
      'inkIoU 0.3 < 0.75',
      'webInkRatio 0.01 < 0.04',
    ])
  })

  it('fails when the fixture has no limits', () => {
    expect(
      evaluateFixture(
        { ssim: 1, pixelDiffRatio: 0, inkIoU: 1, webInkRatio: 1 },
        undefined,
      ),
    ).toEqual(['no thresholds'])
  })
})

describe('inkRatio', () => {
  it('counts pixels away from the background, transparency composited', () => {
    const image = createImage(4, 1, [255, 255, 255, 255])
    image.data.set([0, 0, 0, 255], 0)
    image.data.set([0, 0, 0, 0], 4)
    expect(inkRatio(image, '#FFFFFF')).toBe(0.25)
    expect(inkRatio(image, '#000000')).toBe(0.5)
  })
})

describe('diffFixture', () => {
  const entry = manifest.fixtures.find((f: any) => f.id === 'charts')

  it('scores a baseline against itself as identical', () => {
    const png = readFileSync(join(BASELINE_DIR, 'charts.png'))
    const { summary } = diffFixture(entry, png)
    expect(summary.ssim).toBe(1)
    expect(summary.pixelDiffRatio).toBe(0)
    expect(summary.inkIoU).toBe(1)
    expect(summary.webInkRatio).toBeGreaterThan(0)
    // Decoding and diffing a full baseline takes about 3 s on a CI runner with
    // coverage on, past the 1 s default.
  }, 10_000)

  // Several baselines are cropped or blank, so the Desktop-relative scores
  // alone let an empty Web render through; webInkRatio must catch it.
  it.each(manifest.fixtures.map((f: any) => [f.id, f]))(
    '%s: a blank Web render fails the committed limits',
    (id, fixture: any) => {
      const blank = encodePng(
        createImage(90, 60, [...parseColor(fixture.background), 255]),
      )
      const { summary } = diffFixture(fixture, blank)
      const failures = evaluateFixture(
        summary,
        thresholds.fixtures[id as string].limits,
      )
      expect(failures.join('; ')).toMatch(/webInkRatio/)
    },
    5_000,
  )
})

describe('check-parity arguments', () => {
  it('captures on port 5502 and checks by default', () => {
    const opts = parseParityArgs([])
    expect(opts.update).toBe(false)
    expect(opts.web).toBeUndefined()
    expect(opts.only).toEqual([])
  })

  it('reads --web, --only and --update', () => {
    const opts = parseParityArgs(['--web', 'w', '--only', 'a,b', '--update'])
    expect(opts.web).toMatch(/\/w$/)
    expect(opts.only).toEqual(['a', 'b'])
    expect(opts.update).toBe(true)
  })
})
