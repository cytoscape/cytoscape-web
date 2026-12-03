import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useTableStore } from '../../../../data/hooks/stores/TableStore'
import { useWorkspaceStore } from '../../../../data/hooks/stores/WorkspaceStore'
import { CustomGraphicsType } from '../../../../models/VisualStyleModel'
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
})
