import { act, fireEvent, render, screen } from '@testing-library/react'
import { type OpenUIError, Renderer } from '../openui'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import { useTableStore } from '../../../data/hooks/stores/TableStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import type { Table } from '../../../models/TableModel/Table'

const actions = vi.hoisted(() => ({
  selectElements: vi.fn(() => ({ ok: true, message: 'Selected' })),
  selectByRule: vi.fn(() => ({ ok: true, message: 'Selected 2 nodes' })),
  createFilterFromRule: vi.fn(() => ({ ok: true, message: 'Created filter' })),
  applyStyleMapping: vi.fn(() => ({ ok: true, message: 'Mapped' })),
  describeStyleChange: vi.fn(() => ({
    lines: ['Map node fill color'],
    replaces: [],
  })),
}))
vi.mock('../actions/networkActions', () => actions)

import { buildPresetProgram } from '../model/presets'
import { summarizeTable } from '../model/tableSchema'
import { exploreLibrary } from './exploreLibrary'

const nodeTable: Table = {
  id: 'n',
  columns: [
    { name: 'name', type: 'string' },
    { name: 'degree', type: 'integer' },
    { name: 'type', type: 'string' },
    { name: 'logFC', type: 'double' },
    { name: 'pvalue', type: 'double' },
  ],
  rows: new Map([
    ['1', { name: 'TP53', degree: 2, type: 'tf', logFC: 2.5, pvalue: 0.001 }],
    [
      '2',
      { name: 'MDM2', degree: 8, type: 'kinase', logFC: -0.2, pvalue: 0.5 },
    ],
    ['3', { name: 'ATM', degree: 10, type: 'kinase', logFC: -3, pvalue: 0.01 }],
  ]),
}
const edgeTable: Table = { id: 'e', columns: [], rows: new Map() }

const renderProgram = (
  source: string,
  onError?: (errors: OpenUIError[]) => void,
): ReturnType<typeof render> =>
  render(
    <Renderer response={source} library={exploreLibrary} onError={onError} />,
  )

const originalWidth = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'clientWidth',
)

describe('exploreLibrary', () => {
  beforeAll(() => {
    // jsdom lays nothing out; give the charts a width to draw into
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 400,
    })
  })
  afterAll(() => {
    if (originalWidth !== undefined) {
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalWidth)
    }
  })

  beforeEach(() => {
    Object.values(actions).forEach((fn) => fn.mockClear())
    useWorkspaceStore.setState((s) => ({
      workspace: { ...s.workspace, currentNetworkId: 'net1' },
    }))
    useTableStore.setState({ tables: { net1: { nodeTable, edgeTable } } })
  })

  it('renders the histogram preset with its slider and buttons', () => {
    const program = buildPresetProgram(
      'histogram',
      'node',
      { column: 'degree' },
      summarizeTable(nodeTable, 'node'),
    )
    renderProgram(program)
    expect(screen.getByTestId('explore-histogram')).toBeTruthy()
    expect(
      screen.getAllByTestId('explore-histogram-bar').length,
    ).toBeGreaterThan(0)
    expect(screen.getByTestId('explore-threshold-line')).toBeTruthy()
    expect(screen.getByTestId('explore-slider')).toBeTruthy()
    expect(screen.getByTestId('explore-select-button')).toBeTruthy()
    expect(screen.getByTestId('explore-filter-button')).toBeTruthy()
    expect(screen.getByTestId('explore-style-button')).toBeTruthy()
  })

  it('passes the slider value through the rule to the Select action', () => {
    renderProgram(
      [
        'root = Stack([slider, select])',
        '$t = 5',
        'slider = Slider("Threshold", $t, 0, 10, 1)',
        'select = SelectButton("Select", rule)',
        'rule = Rule("node", "degree", ">=", $t)',
      ].join('\n'),
    )
    fireEvent.click(screen.getByTestId('explore-select-button'))
    expect(actions.selectByRule).toHaveBeenLastCalledWith('net1', {
      table: 'node',
      column: 'degree',
      op: '>=',
      value: 5,
    })

    // MUI renders the thumb as a native range input
    act(() => {
      fireEvent.change(screen.getByRole('slider'), { target: { value: 6 } })
    })
    expect(screen.getByTestId('explore-slider').textContent).toContain('6')
    fireEvent.click(screen.getByTestId('explore-select-button'))
    expect(actions.selectByRule).toHaveBeenLastCalledWith(
      'net1',
      expect.objectContaining({ value: 6 }),
    )
    expect(screen.getByTestId('explore-action-result').textContent).toBe(
      'Selected 2 nodes',
    )
  })

  it('selects the elements of a clicked histogram bar', () => {
    renderProgram('root = Stack([h])\nh = Histogram("node", "degree", 2)')
    const bars = screen.getAllByTestId('explore-histogram-bar')
    fireEvent.click(bars[bars.length - 1])
    expect(actions.selectElements).toHaveBeenCalledWith('net1', 'node', [
      '2',
      '3',
    ])
  })

  it('shows an inline message for a column the table does not have', () => {
    renderProgram('root = Stack([h])\nh = Histogram("node", "nope")')
    expect(screen.getByTestId('explore-chart-error').textContent).toContain(
      'No node column "nope"',
    )
  })

  it('refuses a non-numeric column for a histogram', () => {
    renderProgram('root = Stack([h])\nh = Histogram("node", "type")')
    expect(screen.getByTestId('explore-chart-error').textContent).toContain(
      'not numeric',
    )
  })

  it('drops components outside the library and reports them', () => {
    const onError = vi.fn()
    renderProgram(
      'root = Stack([x, t])\nx = Script("alert(1)")\nt = Text("kept")',
      onError,
    )
    expect(screen.getByText('kept')).toBeTruthy()
    const errors: OpenUIError[] = onError.mock.calls.flatMap((c) => c[0])
    expect(errors.some((e) => e.code === 'unknown-component')).toBe(true)
  })

  it('rejects a Rule with an operator outside the allow-list', () => {
    renderProgram(
      [
        'root = Stack([select])',
        'select = SelectButton("Select", rule)',
        'rule = Rule("node", "name", "regex", "(a+)+$")',
      ].join('\n'),
    )
    // The rule fails its schema, so the button has no rule to run
    const button = screen.queryByTestId('explore-select-button')
    if (button !== null) {
      fireEvent.click(button)
    }
    expect(actions.selectByRule).not.toHaveBeenCalled()
  })

  it('renders text as text, not markup', () => {
    renderProgram('root = Stack([t])\nt = Text("<img src=x onerror=alert(1)>")')
    expect(document.querySelector('img')).toBeNull()
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy()
  })

  it('asks for confirmation before changing the style', () => {
    renderProgram(
      'root = Stack([s])\ns = StyleButton("Color", "nodeColor", "degree", "continuous")',
    )
    fireEvent.click(screen.getByTestId('explore-style-button'))
    expect(actions.applyStyleMapping).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('explore-style-confirm'))
    expect(actions.applyStyleMapping).toHaveBeenCalledWith(
      'net1',
      'nodeColor',
      'degree',
      'continuous',
    )
  })

  it('changes nothing when the style confirmation is cancelled', () => {
    renderProgram(
      'root = Stack([s])\ns = StyleButton("Color", "nodeColor", "degree", "continuous")',
    )
    fireEvent.click(screen.getByTestId('explore-style-button'))
    fireEvent.click(screen.getByTestId('explore-style-cancel'))
    expect(actions.applyStyleMapping).not.toHaveBeenCalled()
  })

  it('draws a volcano plot and highlights points past both cutoffs', () => {
    const program = buildPresetProgram(
      'volcano',
      'node',
      { fc: 'logFC', p: 'pvalue' },
      summarizeTable(nodeTable, 'node'),
    )
    renderProgram(program)
    const points = screen.getAllByTestId('explore-scatter-point')
    expect(points).toHaveLength(3)
    // |logFC| >= 1 and p <= 0.05: TP53 and ATM, not MDM2
    const fills = points.map((p) => p.getAttribute('fill'))
    expect(fills[0]).toBe(fills[2])
    expect(fills[1]).not.toBe(fills[0])
    // x cutoff at +1 and -1, y cutoff at -log10(0.05)
    expect(screen.getAllByTestId('explore-threshold-line')).toHaveLength(3)

    fireEvent.click(points[2])
    expect(actions.selectElements).toHaveBeenCalledWith('net1', 'node', ['3'])
  })

  it('shows element values in the scatter tooltip', () => {
    renderProgram('root = Stack([s])\ns = Scatter("node", "degree", "logFC")')
    fireEvent.mouseMove(screen.getAllByTestId('explore-scatter-point')[0])
    const tooltip = screen.getByTestId('explore-chart-tooltip')
    expect(tooltip.textContent).toContain('TP53')
    expect(tooltip.textContent).toContain('logFC: 2.5')
  })

  it('selects a category from a bar chart', () => {
    renderProgram('root = Stack([b])\nb = BarChart("node", "type")')
    const bars = screen.getAllByTestId('explore-bar')
    // Largest first
    expect(bars[0].textContent).toBe('kinase')
    fireEvent.click(bars[0])
    expect(actions.selectElements).toHaveBeenCalledWith('net1', 'node', [
      '2',
      '3',
    ])
  })

  it('draws one box per group', () => {
    renderProgram(
      'root = Stack([b])\nb = BoxPlot("node", "degree", "", "type")',
    )
    expect(screen.getAllByTestId('explore-box')).toHaveLength(2)
  })
})
