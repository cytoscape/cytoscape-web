#!/usr/bin/env node
// Query and validate area-indexed subsystem traps in .serena/memories/lessons-traps.md.
//
// Usage:
//   node scripts/lessons.mjs --area <a[,b]> [--all]
//   node scripts/lessons.mjs --search <text>
//   node scripts/lessons.mjs --check
//   node scripts/lessons.mjs [--all]

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const AREAS = ['stores', 'db', 'ui', 'app-api', 'testing', 'build']
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const TRAPS_PATH = '.serena/memories/lessons-traps.md'

const USAGE = `Usage:
  node scripts/lessons.mjs --area <a[,b]> [--all]
  node scripts/lessons.mjs --search <text>
  node scripts/lessons.mjs --check
  node scripts/lessons.mjs [--all]
Areas: ${AREAS.join(', ')}
`

function fail(message, code = 2) {
  process.stderr.write(`${message}\n`)
  process.exit(code)
}

function readTraps() {
  const text = readFileSync(join(ROOT, TRAPS_PATH), 'utf8')
  const blocks = []
  for (const chunk of text.split(/^## /m).slice(1)) {
    const nl = chunk.indexOf('\n')
    const heading = (nl === -1 ? chunk : chunk.slice(0, nl)).trim()
    const body = nl === -1 ? '' : chunk.slice(nl + 1)
    blocks.push({ heading, body })
  }
  return blocks
}

function field(body, name) {
  return new RegExp(`^${name}:\\s*(.+)$`, 'm').exec(body)?.[1]?.trim()
}

function areasOf(record) {
  const line = field(record.body, 'Area')
  if (line === undefined) return undefined
  return line
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean)
}

function isActive(record) {
  const status = (field(record.body, 'Status') ?? 'open').toLowerCase()
  return !status.startsWith('codified') && !status.startsWith('archived')
}

function format(record) {
  return `## ${record.heading}\n${record.body.trim()}\n`
}

const args = process.argv.slice(2)
let areaArg
let searchArg
let includeAll = false
let checkMode = false

for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg === '-h' || arg === '--help') {
    process.stdout.write(USAGE)
    process.exit(0)
  } else if (arg === '--all') {
    includeAll = true
  } else if (arg === '--check') {
    checkMode = true
  } else if (arg === '--area') {
    areaArg = args[++i]
    if (!areaArg || areaArg.startsWith('--')) fail('--area needs a value.')
  } else if (arg === '--search') {
    searchArg = args[++i]
    if (!searchArg || searchArg.startsWith('--')) fail('--search needs a value.')
  } else {
    fail(`Unknown argument "${arg}".\n\n${USAGE}`)
  }
}

const traps = readTraps()

if (checkMode) {
  const failures = []
  for (const t of traps) {
    const list = areasOf(t)
    if (!list || list.length === 0) {
      failures.push(`"${t.heading}": missing Area line.`)
    } else {
      for (const a of list) {
        if (!AREAS.includes(a)) {
          failures.push(`"${t.heading}": unknown area "${a}".`)
        }
      }
    }
    const status = field(t.body, 'Status')
    if (status !== undefined && !/^(open|codified|archived)\b/i.test(status)) {
      failures.push(
        `"${t.heading}": Status must start with open, codified, or archived.`,
      )
    }
  }
  if (failures.length > 0) {
    process.stdout.write(`${failures.join('\n')}\n`)
    process.exit(1)
  }
  const active = traps.filter(isActive).length
  process.stdout.write(
    `${traps.length} traps (${active} active, ${traps.length - active} codified/archived)\n`,
  )
  process.exit(0)
}

let filtered = traps
if (searchArg !== undefined) {
  const needle = searchArg.toLowerCase()
  filtered = filtered.filter((t) =>
    `${t.heading}\n${t.body}`.toLowerCase().includes(needle),
  )
} else {
  if (!includeAll) filtered = filtered.filter(isActive)
  if (areaArg !== undefined) {
    const wanted = areaArg
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean)
    for (const a of wanted) {
      if (!AREAS.includes(a)) {
        fail(`Unknown area "${a}". Areas: ${AREAS.join(', ')}.`)
      }
    }
    filtered = filtered.filter((t) =>
      (areasOf(t) ?? []).some((a) => wanted.includes(a)),
    )
  }
}

if (filtered.length === 0) {
  process.stdout.write('No traps match.\n')
} else {
  process.stdout.write(filtered.map(format).join('\n'))
}
