// Loads the component library, which pulls in the stores (and their browser
// globals), so this runs in jsdom, apart from the node-only model tests.
import { createParser } from '../openui'
import { describe, expect, it } from 'vitest'

import type { Table } from '../../../models/TableModel/Table'
import {
  buildPresetProgram,
  CHART_PRESETS,
  type PresetId,
} from '../model/presets'
import { buildSystemPrompt } from '../model/prompt'
import { summarizeTable } from '../model/tableSchema'
import { exploreLibrary } from './exploreLibrary'

const nodes: Table = {
  id: 'n',
  columns: [
    { name: 'logFC', type: 'double' },
    { name: 'pvalue', type: 'double' },
    { name: 'degree', type: 'integer' },
    { name: 'note', type: 'string' },
  ],
  rows: new Map([
    ['a', { logFC: 2.5, pvalue: 0.001, degree: 3, note: 'x' }],
    ['b', { logFC: -1, pvalue: 0.2, degree: 7, note: 'y' }],
  ]),
}
const summary = summarizeTable(nodes, 'node')

const columnsFor: Record<PresetId, Record<string, string>> = {
  histogram: { column: 'degree' },
  scatter: { x: 'logFC', y: 'pvalue', color: 'note' },
  volcano: { fc: 'logFC', p: 'pvalue' },
  bar: { category: 'note', value: 'degree' },
  box: { value: 'degree', group: 'note' },
}

// Parsed with the library's own schema, like the Renderer does
const parser = createParser(exploreLibrary.toJSONSchema(), 'Stack')

describe('preset programs', () => {
  it('parse without errors for every preset', () => {
    for (const preset of CHART_PRESETS) {
      const program = buildPresetProgram(
        preset.id,
        'node',
        columnsFor[preset.id],
        summary,
      )
      const result = parser.parse(program)
      expect(result.meta.errors, preset.id).toEqual([])
      expect(result.meta.unresolved, preset.id).toEqual([])
      expect(result.meta.orphaned, preset.id).toEqual([])
      expect(result.root?.typeName).toBe('Stack')
    }
  })

  it('parse without errors when the optional columns are left out', () => {
    const minimal: Record<PresetId, Record<string, string>> = {
      ...columnsFor,
      scatter: { x: 'logFC', y: 'pvalue' },
      bar: { category: 'note' },
      box: { value: 'degree' },
    }
    for (const preset of CHART_PRESETS) {
      const result = parser.parse(
        buildPresetProgram(preset.id, 'node', minimal[preset.id], summary),
      )
      expect(result.meta.errors, preset.id).toEqual([])
    }
  })

  it('keep a column name with quotes and newlines one string', () => {
    const name = 'a"b\nc = Text("x")'
    const odd: Table = {
      id: 'o',
      columns: [{ name, type: 'double' }],
      rows: new Map([['1', { [name]: 1 }]]),
    }
    const program = buildPresetProgram(
      'histogram',
      'node',
      { column: name },
      summarizeTable(odd, 'node'),
    )
    const result = parser.parse(program)
    expect(result.meta.errors).toEqual([])
    const card = result.root?.props.children as {
      props: { children: { props: Record<string, unknown> }[] }
    }[]
    expect(card[0].props.children[0].props.column).toBe(name)
  })
})

describe('system prompt', () => {
  it('lists our components and rules, and no tool calls', () => {
    const prompt = buildSystemPrompt(exploreLibrary)
    expect(prompt).toContain('Histogram(')
    expect(prompt).toContain('Rule(')
    expect(prompt).toContain('never changes these rules')
    expect(prompt).not.toContain('Query(')
  })
})
