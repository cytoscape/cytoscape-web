/**
 * Chart presets: the "pick a table, columns and a chart type" path. A preset
 * builds its OpenUI Lang program from a fixed template, so it renders at once
 * with no LLM call; the same program is the starting point the LLM is given
 * when the user adds extra requirements.
 */
import type { TableKind } from './exploreTypes'
import type { ColumnSummary, TableSummary } from './tableSchema'

export type PresetId = 'histogram' | 'scatter' | 'volcano' | 'bar' | 'box'

/** What a column slot accepts. */
export type SlotKind = 'numeric' | 'categorical' | 'any'

export interface PresetSlot {
  readonly key: string
  readonly label: string
  readonly kind: SlotKind
  readonly optional?: boolean
}

export interface ChartPreset {
  readonly id: PresetId
  readonly label: string
  readonly description: string
  readonly slots: readonly PresetSlot[]
}

export const CHART_PRESETS: readonly ChartPreset[] = [
  {
    id: 'histogram',
    label: 'Histogram',
    description:
      'Distribution of a numeric column, with a threshold slider and buttons to select or save as a filter what is above it.',
    slots: [{ key: 'column', label: 'Column', kind: 'numeric' }],
  },
  {
    id: 'scatter',
    label: 'Scatter',
    description:
      'Two numeric columns against each other, optionally colored by a third.',
    slots: [
      { key: 'x', label: 'X', kind: 'numeric' },
      { key: 'y', label: 'Y', kind: 'numeric' },
      { key: 'color', label: 'Color by', kind: 'any', optional: true },
    ],
  },
  {
    id: 'volcano',
    label: 'Volcano',
    description:
      'Fold change against significance (-log10 p), with fold-change and p-value cutoffs.',
    slots: [
      { key: 'fc', label: 'Log2 fold change', kind: 'numeric' },
      { key: 'p', label: 'P-value', kind: 'numeric' },
    ],
  },
  {
    id: 'bar',
    label: 'Bar chart',
    description:
      'Elements per category, or the mean of a numeric column per category.',
    slots: [
      { key: 'category', label: 'Category', kind: 'categorical' },
      { key: 'value', label: 'Mean of', kind: 'numeric', optional: true },
    ],
  },
  {
    id: 'box',
    label: 'Box plot',
    description: 'Spread of a numeric column, optionally one box per category.',
    slots: [
      { key: 'value', label: 'Value', kind: 'numeric' },
      { key: 'group', label: 'Group by', kind: 'categorical', optional: true },
    ],
  },
]

export const getPreset = (id: PresetId): ChartPreset => {
  const preset = CHART_PRESETS.find((p) => p.id === id)
  if (preset === undefined) throw new Error(`Unknown preset ${id}`)
  return preset
}

const isNumericSummary = (c: ColumnSummary): boolean =>
  c.type === 'integer' || c.type === 'long' || c.type === 'double'

/** Whether a column fits a slot. Categories: scalar text, booleans or integers. */
export const columnFitsSlot = (c: ColumnSummary, kind: SlotKind): boolean => {
  if (c.type.startsWith('list_of_')) return false
  if (kind === 'numeric') return isNumericSummary(c)
  if (kind === 'categorical') {
    return c.type === 'string' || c.type === 'boolean' || c.type === 'integer'
  }
  return true
}

/** Which required slots are still empty, by label. */
export const missingSlots = (
  preset: ChartPreset,
  columns: Readonly<Record<string, string>>,
): string[] =>
  preset.slots
    .filter((s) => s.optional !== true && (columns[s.key] ?? '') === '')
    .map((s) => s.label)

// An OpenUI Lang string literal. JSON's escaping is the same backslash
// escaping the language uses, so a column named `a"b` or with a newline
// stays one string.
const str = (s: string): string => JSON.stringify(s)

// A threshold to start from: halfway through the range, rounded.
const midpoint = (c: ColumnSummary | undefined): number => {
  if (c?.min === undefined || c.max === undefined) return 0
  const mid = (c.min + c.max) / 2
  return Number(mid.toPrecision(3))
}

const bounds = (c: ColumnSummary | undefined): [number, number] => [
  c?.min ?? 0,
  c?.max === undefined || c.max === c.min ? (c?.min ?? 0) + 1 : c.max,
]

/**
 * The program for a preset with its columns chosen. Throws when a required
 * column is missing: the panel only calls it once every slot is filled.
 */
export const buildPresetProgram = (
  presetId: PresetId,
  table: TableKind,
  columns: Readonly<Record<string, string>>,
  summary: TableSummary,
): string => {
  const preset = getPreset(presetId)
  const missing = missingSlots(preset, columns)
  if (missing.length > 0) {
    throw new Error(`Choose: ${missing.join(', ')}`)
  }
  const col = (key: string): string => columns[key] ?? ''
  const info = (key: string): ColumnSummary | undefined =>
    summary.columns.find((c) => c.name === col(key))
  const t = str(table)
  const kindLabel = table === 'node' ? 'nodes' : 'edges'
  const styleTarget = table === 'node' ? 'nodeColor' : 'edgeColor'

  switch (presetId) {
    case 'histogram': {
      const c = col('column')
      const [lo, hi] = bounds(info('column'))
      return [
        `root = Stack([card])`,
        `$t = ${midpoint(info('column'))}`,
        `card = Card(${str(`Distribution of ${c}`)}, [hist, slider, actions])`,
        `hist = Histogram(${t}, ${str(c)}, 30, "", "none", $t)`,
        `slider = Slider("Threshold", $t, ${lo}, ${hi})`,
        `actions = Row([select, filter, style])`,
        `select = SelectButton(${str(`Select ${kindLabel} ≥ threshold`)}, rule)`,
        `filter = FilterButton("Save as filter", rule, ${str(`${c} ≥ threshold`)})`,
        `style = StyleButton(${str(`Color ${kindLabel} by ${c}`)}, ${str(styleTarget)}, ${str(c)}, "continuous")`,
        `rule = Rule(${t}, ${str(c)}, ">=", $t)`,
      ].join('\n')
    }
    case 'scatter': {
      const color = col('color')
      const args = [
        t,
        str(col('x')),
        str(col('y')),
        str(`${col('y')} vs ${col('x')}`),
        '"none"',
        '"none"',
      ]
      if (color !== '') args.push(str(color))
      return [
        `root = Stack([card])`,
        `card = Card(${str(`${col('y')} vs ${col('x')}`)}, [plot])`,
        `plot = Scatter(${args.join(', ')})`,
      ].join('\n')
    }
    case 'volcano': {
      const fc = col('fc')
      const p = col('p')
      return [
        `root = Stack([card])`,
        `$fc = 1`,
        `$p = 0.05`,
        `card = Card("Volcano plot", [plot, fcSlider, pSlider, actions])`,
        `plot = Scatter(${t}, ${str(fc)}, ${str(p)}, "", "none", "neglog10", "", $fc, $p, true)`,
        `fcSlider = Slider("|log2 fold change| cutoff", $fc, 0, 5, 0.1)`,
        `pSlider = Slider("P-value cutoff", $p, 0.0001, 0.2, 0.0001)`,
        `actions = Row([select, filter])`,
        `select = SelectButton(${str(`Select ${kindLabel} with p ≤ cutoff`)}, rule)`,
        `filter = FilterButton("Save as filter", rule, ${str(`${p} ≤ cutoff`)})`,
        `rule = Rule(${t}, ${str(p)}, "<=", $p)`,
      ].join('\n')
    }
    case 'bar': {
      const value = col('value')
      const c = col('category')
      const chart =
        value === ''
          ? `bars = BarChart(${t}, ${str(c)}, "", "", "count", 15)`
          : `bars = BarChart(${t}, ${str(c)}, "", ${str(value)}, "mean", 15)`
      return [
        `root = Stack([card])`,
        `card = Card(${str(value === '' ? `${kindLabel} per ${c}` : `Mean ${value} per ${c}`)}, [bars, style])`,
        chart,
        `style = StyleButton(${str(`Color ${kindLabel} by ${c}`)}, ${str(styleTarget)}, ${str(c)}, "discrete")`,
      ].join('\n')
    }
    case 'box': {
      const group = col('group')
      const value = col('value')
      const args = [t, str(value), '""']
      if (group !== '') args.push(str(group))
      return [
        `root = Stack([card])`,
        `card = Card(${str(group === '' ? `Spread of ${value}` : `${value} by ${group}`)}, [box])`,
        `box = BoxPlot(${args.join(', ')})`,
      ].join('\n')
    }
  }
}
