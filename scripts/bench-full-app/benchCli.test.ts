// @vitest-environment node
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { benchHelp, checkBenchArgs } from './benchCli.mjs'

const scenarios = [
  { name: 'das', about: 'DAS network' },
  { name: 'root', about: 'hierarchy root' },
]

describe('checkBenchArgs', () => {
  it('accepts no arguments, with three runs of every scenario', () => {
    expect(checkBenchArgs([], scenarios)).toEqual({ runs: 3, only: undefined })
  })

  it('reads --runs and --only', () => {
    expect(
      checkBenchArgs(['--runs', '5', '--only', 'das,root'], scenarios),
    ).toEqual({ runs: 5, only: ['das', 'root'] })
  })

  it('names the unknown scenarios in --only, and the known ones', () => {
    const { error } = checkBenchArgs(['--only', 'das,rot,x'], scenarios)
    expect(error).toContain('rot, x')
    expect(error).toContain('das, root')
  })

  it('rejects --only without a value', () => {
    expect(checkBenchArgs(['--only'], scenarios).error).toContain('--only')
    expect(checkBenchArgs(['--only', '--headless'], scenarios).error).toContain(
      '--only',
    )
  })

  it.each(['0', '-1', 'three', '1.5', '', 'NaN', 'Infinity'])(
    'rejects --runs %j',
    (value) => {
      const { error } = checkBenchArgs(['--runs', value], scenarios)
      expect(error).toContain('--runs')
    },
  )

  it('rejects --runs without a value', () => {
    expect(checkBenchArgs(['--runs'], scenarios).error).toContain('--runs')
  })

  it.each(['--help', '-h'])('asks for help on %s', (flag) => {
    expect(checkBenchArgs(['--only', 'nope', flag], scenarios)).toEqual({
      help: true,
    })
  })
})

describe('benchHelp', () => {
  it('lists every scenario and option', () => {
    const help = benchHelp(scenarios)
    expect(help).toContain('das')
    expect(help).toContain('hierarchy root')
    for (const flag of [
      '--dist',
      '--runs',
      '--only',
      '--headless',
      '--json',
      '--shots',
      '--profile',
      '--profile-dir',
      '--webgl-min',
      '--stream-edges',
      '--edge-releases',
      '--gpu',
      '--renderer',
      '--help',
    ]) {
      expect(help).toContain(flag)
    }
  })
})

// The script itself: a bad argument must end the process before it serves a
// build or launches a browser, so neither run needs --dist.
describe('bench-full-app.mjs', () => {
  const script = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'bench-full-app.mjs',
  )
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8',
      timeout: 20000,
    })

  it('exits 1 on an unknown scenario', { timeout: 30000 }, () => {
    const { status, stderr } = run('--only', 'nope')
    expect(status).toBe(1)
    expect(stderr).toContain('nope')
    expect(stderr).toContain('wp1742')
  })

  it('exits 1 on a bad --runs', { timeout: 30000 }, () => {
    const { status, stderr } = run('--runs', 'abc')
    expect(status).toBe(1)
    expect(stderr).toContain('--runs')
  })

  it('prints the scenarios and options on --help', { timeout: 30000 }, () => {
    const { status, stdout } = run('--help')
    expect(status).toBe(0)
    expect(stdout).toContain('mouse-zoom')
    expect(stdout).toContain('--edge-releases')
  })
})
