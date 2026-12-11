#!/usr/bin/env node
// Checks Cytoscape Web renders against the committed Cytoscape Desktop
// baselines. Needs no Cytoscape Desktop.
//
//   node scripts/render-parity/check-parity.mjs [--only id,id]
//        [--web <dir of Web PNGs>] [--url http://localhost:5502] [--no-build]
//        [--out test-results/render-parity/diff] [--update]
//   node scripts/render-parity/check-parity.mjs --import-baselines <dir>
//
// Without --web it runs capture-web.mjs first (build + `vite preview` on port
// 5502). Each Web PNG is diffed against
// test/fixtures/render-parity/baselines/desktop/<id>.png with diff-png.mjs and
// compared with the limits in test/fixtures/render-parity/thresholds.json.
// --update rewrites thresholds.json from this run's measurements.
// --import-baselines validates a capture-desktop.mjs output directory and
// copies it into the committed baseline directory.
//
// test/playwright/render-parity.spec.ts runs the same check in CI.

import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { pngSize } from './capture-desktop.mjs'
import {
  composite,
  decodePng,
  diffImages,
  encodePng,
  parseColor,
} from './diff-png.mjs'
import {
  FIXTURE_DIR,
  loadManifest,
  REPO_ROOT,
  selectFixtures,
  splitIds,
} from './fixtures.mjs'

export const BASELINE_DIR = join(FIXTURE_DIR, 'baselines/desktop')
export const THRESHOLDS_PATH = join(FIXTURE_DIR, 'thresholds.json')

const DEFAULT_WEB = 'test-results/render-parity/web'
const DEFAULT_OUT = 'test-results/render-parity/diff'

/**
 * How far a metric may move from its measurement before the check fails.
 * `ssim`, `pixelDiffRatio` and `inkIoU` are absolute, on the 0-1 scale.
 * `webInkRatio` is relative: 0.2 allows the Web render to lose 20% of its ink.
 */
export const DEFAULT_MARGINS = {
  ssim: 0.04,
  pixelDiffRatio: 0.02,
  inkIoU: 0.06,
  webInkRatio: 0.2,
}

/** Channel delta from the background that counts as ink; diff-png's default. */
const INK_THRESHOLD = 24

const METRICS = ['ssim', 'pixelDiffRatio', 'inkIoU', 'webInkRatio']
const LIMITS = ['minSsim', 'maxPixelDiffRatio', 'minInkIoU', 'minWebInkRatio']
const PRIVATE = /ndexbio|\/Users\/|\/home\/|\.agents/i

const round = (v) => Math.round(v * 1e4) / 1e4
// Ink covers a few percent of a sparse fixture: keep one more digit.
const round5 = (v) => Math.round(v * 1e5) / 1e5
const clamp = (v) => Math.min(1, Math.max(0, v))
const inUnit = (v) => typeof v === 'number' && v >= 0 && v <= 1

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

export const loadBaselines = (dir = BASELINE_DIR) =>
  readJson(join(dir, 'baselines.json'))

export const loadThresholds = (file = THRESHOLDS_PATH) => readJson(file)

/** Limits for one fixture: its measurement loosened by the margins. */
export function deriveLimits(measured, margins = DEFAULT_MARGINS) {
  return {
    minSsim: round(clamp(measured.ssim - margins.ssim)),
    maxPixelDiffRatio: round(
      clamp(measured.pixelDiffRatio + margins.pixelDiffRatio),
    ),
    minInkIoU: round(clamp(measured.inkIoU - margins.inkIoU)),
    minWebInkRatio: round5(
      clamp(measured.webInkRatio * (1 - margins.webInkRatio)),
    ),
  }
}

/**
 * Share of the image's pixels that are ink: more than INK_THRESHOLD from the
 * background in some channel. Independent of the Desktop baseline, so a Web
 * render that loses content fails even where the baseline is cropped or blank.
 */
export function inkRatio(image, background) {
  const bg = parseColor(background)
  const flat = composite(image, bg)
  let ink = 0
  for (let i = 0; i < flat.data.length; i += 4) {
    if (
      Math.abs(flat.data[i] - bg[0]) > INK_THRESHOLD ||
      Math.abs(flat.data[i + 1] - bg[1]) > INK_THRESHOLD ||
      Math.abs(flat.data[i + 2] - bg[2]) > INK_THRESHOLD
    ) {
      ink++
    }
  }
  return round5(ink / (image.width * image.height))
}

/**
 * Compares a diff summary with one fixture's limits. Returns one message per
 * metric outside its limit; empty when the fixture passes.
 */
export function evaluateFixture(summary, limits) {
  if (limits === undefined) return ['no thresholds']
  const failures = []
  if (summary.ssim < limits.minSsim) {
    failures.push(`ssim ${summary.ssim} < ${limits.minSsim}`)
  }
  if (summary.pixelDiffRatio > limits.maxPixelDiffRatio) {
    failures.push(
      `pixelDiffRatio ${summary.pixelDiffRatio} > ${limits.maxPixelDiffRatio}`,
    )
  }
  if (summary.inkIoU < limits.minInkIoU) {
    failures.push(`inkIoU ${summary.inkIoU} < ${limits.minInkIoU}`)
  }
  if (summary.webInkRatio < limits.minWebInkRatio) {
    failures.push(
      `webInkRatio ${summary.webInkRatio} < ${limits.minWebInkRatio}`,
    )
  }
  return failures
}

/** Errors in a thresholds file, checked against the manifest. */
export function validateThresholds(thresholds, manifest) {
  const errors = []
  for (const name of METRICS) {
    if (!inUnit(thresholds.margins?.[name])) {
      errors.push(`margins.${name} must be in [0, 1]`)
    }
  }
  const records = thresholds.fixtures ?? {}
  const ids = new Set(manifest.fixtures.map((f) => f.id))
  for (const id of ids) {
    const record = records[id]
    if (record === undefined) {
      errors.push(`${id}: no thresholds`)
      continue
    }
    for (const name of METRICS) {
      if (!inUnit(record.measured?.[name])) {
        errors.push(`${id}: measured.${name} must be in [0, 1]`)
      }
    }
    for (const name of LIMITS) {
      if (!inUnit(record.limits?.[name])) {
        errors.push(`${id}: limits.${name} must be in [0, 1]`)
      }
    }
    const defect = record.baselineDefect
    if (
      defect !== undefined &&
      (typeof defect !== 'string' || defect.trim() === '')
    ) {
      errors.push(`${id}: baselineDefect must be a non-empty string`)
    }
  }
  for (const id of Object.keys(records)) {
    if (!ids.has(id)) errors.push(`${id}: not in the manifest`)
  }
  return errors
}

const sha256 = (file) =>
  createHash('sha256').update(readFileSync(file)).digest('hex')

/**
 * Errors in a baselines.json, checked against the manifest, the fixture files
 * and the PNGs in `dir`.
 */
export function validateBaselines(baselines, manifest, dir = BASELINE_DIR) {
  const errors = []
  const records = new Map((baselines.fixtures ?? []).map((r) => [r.id, r]))
  for (const entry of manifest.fixtures) {
    const record = records.get(entry.id)
    if (record === undefined) {
      errors.push(`${entry.id}: no baseline`)
      continue
    }
    if (record.file !== entry.file) {
      errors.push(`${entry.id}: baseline names ${record.file}`)
    }
    if (record.fixtureSha256 !== sha256(entry.path)) {
      errors.push(
        `${entry.id}: fixture changed since the baseline was captured`,
      )
    }
    const png = join(dir, String(record.png))
    if (!existsSync(png)) {
      errors.push(`${entry.id}: ${record.png} is missing`)
      continue
    }
    const size = pngSize(readFileSync(png))
    if (size.width !== record.width || size.height !== record.height) {
      errors.push(
        `${entry.id}: ${record.png} is ${size.width}x${size.height}, ` +
          `baselines.json says ${record.width}x${record.height}`,
      )
    }
  }
  for (const id of records.keys()) {
    if (!manifest.fixtures.some((f) => f.id === id)) {
      errors.push(`${id}: not in the manifest`)
    }
  }
  return errors
}

/**
 * Diffs one Web PNG (a Buffer) against the fixture's Desktop baseline.
 * Desktop is image A, Web is image B. Returns diffImages' result.
 */
export function diffFixture(
  entry,
  webPng,
  { baselineDir = BASELINE_DIR } = {},
) {
  const desktop = decodePng(readFileSync(join(baselineDir, `${entry.id}.png`)))
  const web = decodePng(webPng)
  const result = diffImages(desktop, web, { background: entry.background })
  return {
    ...result,
    summary: {
      ...result.summary,
      webInkRatio: inkRatio(web, entry.background),
    },
  }
}

export function parseParityArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      only: { type: 'string' },
      web: { type: 'string' },
      url: { type: 'string' },
      'no-build': { type: 'boolean', default: false },
      out: { type: 'string', default: DEFAULT_OUT },
      update: { type: 'boolean', default: false },
      'import-baselines': { type: 'string' },
    },
  })
  return {
    only: splitIds(values.only),
    web: values.web === undefined ? undefined : resolve(REPO_ROOT, values.web),
    url: values.url,
    build: !values['no-build'],
    out: resolve(REPO_ROOT, values.out),
    update: values.update,
    importBaselines:
      values['import-baselines'] === undefined
        ? undefined
        : resolve(REPO_ROOT, values['import-baselines']),
  }
}

/** Validates a captured baseline directory and copies it to BASELINE_DIR. */
function importBaselines(source, manifest) {
  const metadataPath = join(source, 'baselines.json')
  const baselines = readJson(metadataPath)
  const errors = validateBaselines(baselines, manifest, source)
  if (PRIVATE.test(readFileSync(metadataPath, 'utf8'))) {
    errors.push('baselines.json names a private path or host')
  }
  if (errors.length > 0) {
    process.stderr.write(`${errors.join('\n')}\n`)
    return 1
  }
  mkdirSync(BASELINE_DIR, { recursive: true })
  for (const record of baselines.fixtures) {
    copyFileSync(join(source, record.png), join(BASELINE_DIR, record.png))
  }
  copyFileSync(metadataPath, join(BASELINE_DIR, 'baselines.json'))
  process.stdout.write(
    `${baselines.fixtures.length} baselines imported → ${BASELINE_DIR}\n`,
  )
  return 0
}

async function captureWeb(opts) {
  const { main: capture } = await import('./capture-web.mjs')
  const args = ['--out', DEFAULT_WEB]
  if (opts.only.length > 0) args.push('--only', opts.only.join(','))
  if (opts.url !== undefined) args.push('--url', opts.url)
  if (!opts.build) args.push('--no-build')
  const code = await capture(args)
  return { code, dir: resolve(REPO_ROOT, DEFAULT_WEB) }
}

function writeThresholds(previous, measuredById, baselines, webDir) {
  const margins = { ...DEFAULT_MARGINS, ...previous?.margins }
  const fixtures = { ...previous?.fixtures }
  for (const [id, measured] of Object.entries(measuredById)) {
    const baselineDefect = fixtures[id]?.baselineDefect
    fixtures[id] = {
      ...(baselineDefect === undefined ? {} : { baselineDefect }),
      measured,
      limits: deriveLimits(measured, margins),
    }
  }
  const capturesPath = join(webDir, 'web-captures.json')
  const captures = existsSync(capturesPath) ? readJson(capturesPath) : undefined
  const thresholds = {
    description:
      'Measured Desktop-vs-Web scores per render-parity fixture and the limits ' +
      'check-parity.mjs and test/playwright/render-parity.spec.ts enforce. ' +
      'limits = measured loosened by margins. Regenerate with ' +
      '`node scripts/render-parity/check-parity.mjs --update`.',
    desktop: `Cytoscape ${baselines.cyrest?.cytoscapeVersion ?? 'unknown'}`,
    web: {
      browser: captures?.browser ?? previous?.web?.browser ?? 'unknown',
      platform: captures?.os?.platform ?? previous?.web?.platform ?? 'unknown',
      viewport: captures?.viewport ?? previous?.web?.viewport,
      deviceScaleFactor: 1,
    },
    margins,
    fixtures: Object.fromEntries(
      Object.entries(fixtures).sort(([a], [b]) => a.localeCompare(b)),
    ),
  }
  writeFileSync(THRESHOLDS_PATH, `${JSON.stringify(thresholds, null, 2)}\n`)
}

export async function main(argv) {
  const opts = parseParityArgs(argv)
  const manifest = loadManifest()
  if (opts.importBaselines !== undefined) {
    return importBaselines(opts.importBaselines, manifest)
  }

  const baselines = loadBaselines()
  const baselineErrors = validateBaselines(baselines, manifest)
  if (baselineErrors.length > 0) {
    process.stderr.write(`${baselineErrors.join('\n')}\n`)
    return 1
  }
  const fixtures = selectFixtures(manifest.fixtures, opts.only)

  let webDir = opts.web
  if (webDir === undefined) {
    const captured = await captureWeb(opts)
    if (captured.code !== 0) return captured.code
    webDir = captured.dir
  }

  const previous = existsSync(THRESHOLDS_PATH) ? loadThresholds() : undefined
  const measuredById = {}
  let failed = 0
  for (const entry of fixtures) {
    const webPng = join(webDir, `${entry.id}.png`)
    if (!existsSync(webPng)) {
      failed++
      process.stderr.write(`FAIL ${entry.id}: no Web PNG at ${webPng}\n`)
      continue
    }
    const result = diffFixture(entry, readFileSync(webPng))
    const { ssim, pixelDiffRatio, inkIoU, webInkRatio } = result.summary
    measuredById[entry.id] = { ssim, pixelDiffRatio, inkIoU, webInkRatio }

    const outDir = join(opts.out, entry.id)
    mkdirSync(outDir, { recursive: true })
    writeFileSync(
      join(outDir, 'summary.json'),
      `${JSON.stringify(result.summary, null, 2)}\n`,
    )
    writeFileSync(
      join(outDir, 'side-by-side.png'),
      encodePng(result.sideBySide),
    )
    writeFileSync(join(outDir, 'diff.png'), encodePng(result.heatmap))

    const scores =
      `ssim ${ssim} pixelDiffRatio ${pixelDiffRatio} inkIoU ${inkIoU} ` +
      `webInkRatio ${webInkRatio}`
    if (opts.update) {
      process.stdout.write(`set  ${entry.id}: ${scores}\n`)
      continue
    }
    const failures = evaluateFixture(
      result.summary,
      previous?.fixtures?.[entry.id]?.limits,
    )
    if (failures.length > 0) {
      failed++
      process.stderr.write(`FAIL ${entry.id}: ${failures.join('; ')}\n`)
    } else {
      process.stdout.write(`ok   ${entry.id}: ${scores}\n`)
    }
  }

  if (opts.update && failed === 0) {
    writeThresholds(previous, measuredById, baselines, webDir)
    process.stdout.write(`thresholds written → ${THRESHOLDS_PATH}\n`)
  }
  process.stdout.write(
    `${fixtures.length - failed} passed, ${failed} failed; ` +
      `artifacts → ${opts.out}\n`,
  )
  return failed > 0 ? 1 : 0
}

if (
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (e) => {
      process.stderr.write(`${e?.stack ?? e}\n`)
      process.exitCode = 1
    },
  )
}
