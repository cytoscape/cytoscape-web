// Argument checks and --help text for bench-full-app.mjs. No Playwright or
// file access here, so the script can reject a bad command line before it
// serves a build or launches a browser.

const DEFAULT_RUNS = 3

const OPTIONS = [
  ['--dist <dir>', 'Built app to serve (required): a folder with index.html'],
  [
    '--runs <n>',
    `Timed runs per scenario, a positive integer (default ${DEFAULT_RUNS})`,
  ],
  ['--only <a,b>', 'Run these scenarios only, comma-separated'],
  ['--headless', 'No browser window; WebGL is software unless --gpu'],
  ['--gpu', 'Full Chromium with ANGLE on Metal'],
  ['--json <file>', 'Write the medians to this file'],
  ['--shots <dir>', 'Save the main pane as <scenario>.png after each run'],
  ['--profile', 'Add one run per scenario under a V8 CPU profile'],
  ['--profile-dir <dir>', 'Where --profile writes <scenario>.cpuprofile'],
  ['--renderer <r>', 'Renderer choice: auto, webgl, canvas or zoom'],
  ['--webgl-min <n>', "Override config.json's webglMinElements"],
  ['--stream-edges <n>', 'Edges a framed load draws as it adds them'],
  [
    '--edge-releases <s>',
    'When a framed load shows held edges: 0.25,0.5 | none | every:500',
  ],
  ['--help, -h', 'Print this text and exit'],
]

const table = (rows) => {
  const width = Math.max(...rows.map(([left]) => left.length))
  return rows.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`)
}

/**
 * The --help text.
 * @param {{ name: string, about: string }[]} scenarios
 * @returns {string}
 */
export const benchHelp = (scenarios) =>
  [
    'Usage: node scripts/bench-full-app.mjs --dist <dir> [options]',
    '',
    'Options:',
    ...table(OPTIONS),
    '',
    'Scenarios:',
    ...table(scenarios.map(({ name, about }) => [name, about])),
  ].join('\n')

/**
 * Check --runs and --only before any work starts.
 * @param {string[]} args process.argv.slice(2)
 * @param {{ name: string }[]} scenarios
 * @returns {{ help: true } | { error: string } |
 *   { runs: number, only: string[] | undefined }}
 */
export const checkBenchArgs = (args, scenarios) => {
  if (args.includes('--help') || args.includes('-h')) return { help: true }

  let runs = DEFAULT_RUNS
  const runsAt = args.indexOf('--runs')
  if (runsAt !== -1) {
    const value = args[runsAt + 1]
    if (value === undefined || !/^[1-9]\d*$/.test(value)) {
      return {
        error: `--runs needs a positive integer, got ${
          value === undefined ? 'nothing' : JSON.stringify(value)
        }`,
      }
    }
    runs = Number(value)
  }

  let only
  const onlyAt = args.indexOf('--only')
  if (onlyAt !== -1) {
    const known = scenarios.map((s) => s.name)
    const value = args[onlyAt + 1]
    if (value === undefined || value.startsWith('--')) {
      return {
        error: `--only needs scenario names. Scenarios: ${known.join(', ')}`,
      }
    }
    only = value.split(',')
    const unknown = only.filter((name) => !known.includes(name))
    if (unknown.length > 0) {
      return {
        error: `--only names unknown scenarios: ${unknown.join(', ')}. Scenarios: ${known.join(', ')}`,
      }
    }
  }

  return { runs, only }
}
