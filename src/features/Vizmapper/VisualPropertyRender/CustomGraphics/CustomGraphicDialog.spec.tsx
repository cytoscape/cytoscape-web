import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useTableStore } from '../../../../data/hooks/stores/TableStore'
import { useWorkspaceStore } from '../../../../data/hooks/stores/WorkspaceStore'
import { Column } from '../../../../models/TableModel/Column'
import { CustomGraphicsType } from '../../../../models/VisualStyleModel'
import { customGraphicSvg } from '../../../../models/VisualStyleModel/impl/customGraphics/chartSvg'
import { chartSeries } from '../../../../models/VisualStyleModel/impl/customGraphics/customGraphicsData'
import {
  CustomGraphicsNameType,
  CustomGraphicsTypeType,
} from '../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { CustomGraphicDialog } from './CustomGraphicDialog'

const NETWORK_ID = 'net1'

const imageValue: CustomGraphicsType = {
  type: CustomGraphicsTypeType.Image,
  name: CustomGraphicsNameType.Image,
  properties: { url: 'https://example.com/img.png' },
}

const svgImageValue: CustomGraphicsType = {
  type: CustomGraphicsTypeType.Image,
  name: CustomGraphicsNameType.SVGImage,
  properties: { url: 'https://example.com/img.svg', id: 7, tag: 'kept' },
}

const pieValue: CustomGraphicsType = {
  type: CustomGraphicsTypeType.Chart,
  name: CustomGraphicsNameType.PieChart,
  properties: {
    cy_range: [0, 1],
    cy_colorScheme: '',
    cy_startAngle: 0,
    cy_colors: [],
    cy_dataColumns: [],
  },
}

// A Desktop LineChart with properties this dialog has no control for.
const lineValue: CustomGraphicsType = {
  type: CustomGraphicsTypeType.Chart,
  name: CustomGraphicsNameType.LineChart,
  properties: {
    cy_dataColumns: ['a', 'b'],
    cy_colors: ['#ff0000', '#00ff00'],
    cy_colorScheme: 'CUSTOM',
    cy_lineWidth: 3,
    cy_axisColor: '#41ab5d',
    cy_showRangeAxis: true,
    x_appProperty: { keep: true },
  },
}

const barValue: CustomGraphicsType = {
  type: CustomGraphicsTypeType.Chart,
  name: CustomGraphicsNameType.BarChart,
  properties: {
    cy_dataColumns: ['a', 'b', 'c'],
    cy_colors: ['#ff0000', '#ffffff', '#0000ff'],
    cy_colorScheme: 'CUSTOM',
    cy_type: 'HEAT_STRIPS',
  },
}

const ALL_LABELS = [
  'Pie Chart',
  'Donut Chart',
  'Bar Chart',
  'Box Chart',
  'Heat Map',
  'Line Chart',
  'Linear Gradient',
  'Radial Gradient',
  'Image',
]

const renderDialog = (initialValue: CustomGraphicsType | null) => {
  const onConfirm = vi.fn()
  render(
    <CustomGraphicDialog
      open={true}
      initialValue={initialValue}
      currentNetworkId={NETWORK_ID}
      onCancel={vi.fn()}
      onConfirm={onConfirm}
    />,
  )
  return onConfirm
}

// Match exact text so the 'Image URL' heading is not mistaken for the card.
const cardLabels = (label: string) =>
  screen.queryAllByText(label, { exact: true })

const confirm = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))

describe('CustomGraphicDialog', () => {
  beforeEach(() => {
    useTableStore.setState({ tables: {} })
    useWorkspaceStore.setState({
      workspace: { currentNetworkId: NETWORK_ID } as any,
    })
    vi.clearAllMocks()
  })

  it('offers every chart, gradient and image kind for a new value', () => {
    renderDialog(null)

    ALL_LABELS.forEach((label) => {
      expect([label, cardLabels(label).length > 0]).toEqual([label, true])
    })
  })

  it('offers every kind when editing an existing value', () => {
    renderDialog(pieValue)

    ALL_LABELS.forEach((label) => {
      expect([label, cardLabels(label).length > 0]).toEqual([label, true])
    })
  })

  it('opens an existing image on the image kind', () => {
    renderDialog(imageValue)

    expect(
      screen
        .getByTestId('custom-graphic-kind-image')
        .getAttribute('aria-pressed'),
    ).toBe('true')
  })

  it('confirms a Desktop LineChart without dropping or changing a property', () => {
    const onConfirm = renderDialog(lineValue)

    expect(
      screen
        .getByTestId('custom-graphic-kind-line')
        .getAttribute('aria-pressed'),
    ).toBe('true')
    confirm()

    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onConfirm.mock.calls[0][0]).toEqual(lineValue)
  })

  it('keeps the SVG image class and its other properties on confirm', () => {
    const onConfirm = renderDialog(svgImageValue)
    confirm()

    expect(onConfirm.mock.calls[0][0]).toEqual(svgImageValue)
  })

  it('previews a bar chart as an SVG image', () => {
    renderDialog(barValue)

    const preview = screen.getByTestId('custom-graphic-preview-svg')
    expect(preview.getAttribute('src')).toMatch(/^data:image\/svg\+xml,/)
  })

  it('edits the bar chart type and keeps the other properties', () => {
    const onConfirm = renderDialog(barValue)

    fireEvent.change(screen.getByTestId('custom-graphic-bar-type'), {
      target: { value: 'UP_DOWN' },
    })
    confirm()

    expect(onConfirm.mock.calls[0][0]).toEqual({
      ...barValue,
      properties: { ...barValue.properties, cy_type: 'UP_DOWN' },
    })
  })

  it('authors a linear gradient from scratch', () => {
    const onConfirm = renderDialog(null)

    fireEvent.click(screen.getByTestId('custom-graphic-kind-linearGradient'))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(
      screen.getByTestId('custom-graphic-preview-svg').getAttribute('src'),
    ).toMatch(/^data:image\/svg\+xml,/)
    fireEvent.change(screen.getByTestId('custom-graphic-gradient-angle'), {
      target: { value: '90' },
    })
    confirm()

    const value = onConfirm.mock.calls[0][0] as CustomGraphicsType
    expect(value.type).toBe(CustomGraphicsTypeType.Chart)
    expect(value.name).toBe(CustomGraphicsNameType.LinearGradient)
    expect(value.properties).toEqual({
      cy_angle: 90,
      cy_gradientFractions: [0, 1],
      cy_gradientColors: ['#FFFFFF', '#1976D2'],
    })
  })

  it('authors a radial gradient with a third stop', () => {
    const onConfirm = renderDialog(null)

    fireEvent.click(screen.getByTestId('custom-graphic-kind-radialGradient'))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByTestId('custom-graphic-gradient-add-stop'))
    confirm()

    const value = onConfirm.mock.calls[0][0] as CustomGraphicsType
    expect(value.name).toBe(CustomGraphicsNameType.RadialGradient)
    const properties = value.properties as Record<string, unknown>
    expect(properties.cy_gradientFractions).toEqual([0, 1, 1])
    expect((properties.cy_gradientColors as string[]).length).toBe(3)
  })

  describe('chart labels', () => {
    const labelTable = () => ({
      id: NETWORK_ID,
      columns: [
        { name: 'a', type: 'double' },
        { name: 'b', type: 'double' },
        { name: 'c', type: 'double' },
        { name: 'name', type: 'string' },
        { name: 'genes', type: 'list_of_string' },
        { name: 'groups', type: 'list_of_string' },
        { name: 'counts', type: 'list_of_integer' },
      ],
      rows: new Map([
        [
          'n1',
          {
            a: 1,
            b: 2,
            c: 3,
            name: 'n1',
            genes: ['geneA', 'geneB', 'geneC'],
            groups: ['colA', 'colB', 'colC'],
            counts: [1, 2, 3],
          },
        ],
      ]),
    })

    beforeEach(() => {
      useTableStore.setState({
        tables: {
          [NETWORK_ID]: { nodeTable: labelTable(), edgeTable: labelTable() },
        } as any,
      })
    })

    const optionValues = (testId: string) =>
      Array.from(
        (screen.getByTestId(testId) as HTMLSelectElement).options,
        (option) => option.value,
      )

    const previewSvg = () =>
      decodeURIComponent(
        screen
          .getByTestId('custom-graphic-preview-svg')
          .getAttribute('src')!
          .replace(/^data:image\/svg\+xml,/, ''),
      )

    const LABEL_TEST_IDS = [
      'custom-graphic-show-item-labels',
      'custom-graphic-item-labels-column',
      'custom-graphic-item-label-font-size',
      'custom-graphic-domain-labels-column',
      'custom-graphic-domain-label-position',
    ]

    it.each([
      ['bar', barValue],
      ['box', { ...barValue, name: CustomGraphicsNameType.BoxChart }],
      ['line', lineValue],
    ])('shows the label controls for a %s chart', (_, value) => {
      renderDialog(value as CustomGraphicsType)

      LABEL_TEST_IDS.forEach((testId) => {
        expect([testId, screen.queryByTestId(testId) !== null]).toEqual([
          testId,
          true,
        ])
      })
      expect(optionValues('custom-graphic-item-labels-column')).toEqual([
        '',
        'genes',
        'groups',
      ])
      expect(optionValues('custom-graphic-domain-labels-column')).toEqual([
        '',
        'genes',
        'groups',
      ])
      expect(optionValues('custom-graphic-domain-label-position')).toEqual([
        'STANDARD',
        'UP_45',
        'DOWN_45',
        'UP_90',
        'DOWN_90',
      ])
    })

    it('hides the label controls for a heat map', () => {
      renderDialog({ ...barValue, name: CustomGraphicsNameType.HeatMapChart })

      LABEL_TEST_IDS.forEach((testId) => {
        expect(screen.queryByTestId(testId)).toBeNull()
      })
    })

    it('authors the labels and keeps the properties it does not show', () => {
      const onConfirm = renderDialog(lineValue)

      fireEvent.click(screen.getByTestId('custom-graphic-show-item-labels'))
      fireEvent.change(
        screen.getByTestId('custom-graphic-item-labels-column'),
        { target: { value: 'genes' } },
      )
      fireEvent.change(
        screen.getByTestId('custom-graphic-item-label-font-size'),
        { target: { value: '4' } },
      )
      fireEvent.change(
        screen.getByTestId('custom-graphic-domain-labels-column'),
        { target: { value: 'groups' } },
      )
      fireEvent.change(
        screen.getByTestId('custom-graphic-domain-label-position'),
        { target: { value: 'UP_45' } },
      )
      confirm()

      expect(onConfirm.mock.calls[0][0]).toEqual({
        ...lineValue,
        properties: {
          ...lineValue.properties,
          cy_showItemLabels: true,
          cy_itemLabelsColumn: 'genes',
          cy_itemLabelFontSize: 4,
          cy_domainLabelsColumn: 'groups',
          cy_domainLabelPosition: 'UP_45',
          cy_range: [0, 2],
          cy_autoRange: true,
        },
      })
    })

    it('removes a label column chosen as None', () => {
      const onConfirm = renderDialog({
        ...barValue,
        properties: { ...barValue.properties, cy_itemLabelsColumn: 'genes' },
      })

      fireEvent.change(
        screen.getByTestId('custom-graphic-item-labels-column'),
        { target: { value: '' } },
      )
      confirm()

      // The range is derived from the node table: 0 to the largest value.
      expect(onConfirm.mock.calls[0][0]).toEqual({
        ...barValue,
        properties: {
          ...barValue.properties,
          cy_range: [0, 3],
          cy_autoRange: true,
        },
      })
    })

    it('previews the item and domain labels of the first node', () => {
      renderDialog({
        ...barValue,
        properties: {
          ...barValue.properties,
          cy_type: 'GROUPED',
          cy_showItemLabels: true,
          cy_itemLabelsColumn: 'genes',
          cy_showDomainAxis: true,
          cy_domainLabelsColumn: 'groups',
        },
      })

      const svg = previewSvg()
      expect(svg).toContain('>geneA<')
      expect(svg).toContain('>colC<')
    })
  })

  it('keeps an unknown class unchanged until the user picks a kind', () => {
    renderDialog({
      type: CustomGraphicsTypeType.Chart,
      name: 'org.example.AppChart',
      properties: { anything: 1 },
    } as unknown as CustomGraphicsType)

    const alert = screen.getByTestId('custom-graphic-unknown-class')
    expect(alert.textContent).toContain('org.example.AppChart')
    expect(alert.textContent).toContain('kept unchanged')
    const confirmButton = screen.getByRole('button', { name: 'Confirm' })
    expect(confirmButton.hasAttribute('disabled')).toBe(true)
    expect(
      screen
        .getByTestId('custom-graphic-kind-pie')
        .getAttribute('aria-pressed'),
    ).toBe('false')

    fireEvent.click(screen.getByTestId('custom-graphic-kind-linearGradient'))
    expect(confirmButton.hasAttribute('disabled')).toBe(false)
  })

  it('opens a chart with inline cy_values complete, with its properties', () => {
    const value: CustomGraphicsType = {
      type: CustomGraphicsTypeType.Chart,
      name: CustomGraphicsNameType.BarChart,
      properties: { cy_values: [1, 2, 3], cy_type: 'GROUPED' } as any,
    }
    const onConfirm = renderDialog(value)

    expect(screen.queryByText('Please add attributes first.')).toBeNull()
    expect(screen.queryByText('Add attributes to see preview')).toBeNull()
    fireEvent.change(screen.getByTestId('custom-graphic-bar-type'), {
      target: { value: 'STACKED' },
    })
    confirm()
    expect(
      (onConfirm.mock.calls[0][0] as CustomGraphicsType).properties,
    ).toMatchObject({ cy_values: [1, 2, 3], cy_type: 'STACKED' })
  })

  it('disables the chart kinds, not gradients or image, without numeric columns', () => {
    renderDialog(null)

    expect(
      screen
        .getByTestId('custom-graphic-kind-bar')
        .getAttribute('aria-disabled'),
    ).toBe('true')
    expect(
      screen
        .getByTestId('custom-graphic-kind-linearGradient')
        .getAttribute('aria-disabled'),
    ).toBe('false')
  })

  describe('list columns', () => {
    const listColumns = [
      { name: 'name', type: 'string' },
      { name: 'expr1', type: 'list_of_double' },
      { name: 'expr2', type: 'list_of_double' },
    ] as Column[]
    const listRow = {
      name: 'n1',
      expr1: [1, 2, 3, 4, 5],
      expr2: [2, 3, 4],
    }

    beforeEach(() => {
      const table = () => ({
        id: NETWORK_ID,
        columns: listColumns,
        rows: new Map([['n1', listRow]]),
      })
      useTableStore.setState({
        tables: {
          [NETWORK_ID]: { nodeTable: table(), edgeTable: table() },
        } as any,
      })
    })

    const moveAllToSelected = () =>
      fireEvent.click(
        within(
          screen.getByLabelText('Move all to Selected Attributes'),
        ).getByRole('button'),
      )

    it('authors a box chart over list_of_double columns, one box per list', () => {
      const onConfirm = renderDialog(null)

      expect(
        screen
          .getByTestId('custom-graphic-kind-box')
          .getAttribute('aria-disabled'),
      ).toBe('false')
      fireEvent.click(screen.getByTestId('custom-graphic-kind-box'))
      fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      expect(screen.getByText('1. expr1')).toBeTruthy()
      expect(screen.getByText('2. expr2')).toBeTruthy()
      moveAllToSelected()
      while (screen.queryByRole('button', { name: 'Confirm' }) === null) {
        fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      }
      confirm()

      const value = onConfirm.mock.calls[0][0] as CustomGraphicsType
      expect(value.name).toBe(CustomGraphicsNameType.BoxChart)
      const properties = value.properties as Record<string, unknown>
      expect(properties.cy_dataColumns).toEqual(['expr1', 'expr2'])
      const series = chartSeries(properties, listColumns, listRow)
      expect(series).toEqual([listRow.expr1, listRow.expr2])
      const svg = customGraphicSvg(
        { type: value.type, name: value.name, properties },
        series,
        60,
        60,
      )
      expect(svg?.match(/<rect /g)?.length).toBe(2)
    })

    it('disables pie and donut, and keeps the list chart kinds, with only list columns', () => {
      renderDialog(null)

      const disabled = (id: string) =>
        screen
          .getByTestId(`custom-graphic-kind-${id}`)
          .getAttribute('aria-disabled')
      expect(disabled('pie')).toBe('true')
      expect(disabled('ring')).toBe('true')
      for (const id of ['bar', 'box', 'heatMap', 'line']) {
        expect(disabled(id)).toBe('false')
      }
      expect(
        screen.getByTestId('custom-graphic-only-list-columns'),
      ).toBeTruthy()
      // Pie is the default kind; Next stays blocked on it.
      fireEvent.click(screen.getByRole('button', { name: 'Next' }))
      expect(screen.queryByText('1. expr1')).toBeNull()
    })
  })
})
