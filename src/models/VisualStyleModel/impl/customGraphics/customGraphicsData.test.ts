// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { Column } from '../../../TableModel'
import {
  CustomGraphicsNameType,
  CustomGraphicsType,
} from '../../VisualPropertyValue/CustomGraphicsType'
import {
  chartColumns,
  chartLabels,
  chartSeries,
  CHART_KINDS,
  customGraphicsKind,
  slotHoldsGradient,
  slotHoldsImage,
} from './customGraphicsData'

const columns: Column[] = [
  { name: 'expr', type: 'list_of_double' },
  { name: 'counts', type: 'list_of_long' },
  { name: 'a', type: 'double' },
  { name: 'b', type: 'integer' },
  { name: 'label', type: 'string' },
]

const graphic = (name: string, type = 'chart'): CustomGraphicsType =>
  ({ type, name, properties: {} }) as CustomGraphicsType

describe('slotHoldsGradient', () => {
  const none = graphic(CustomGraphicsNameType.None)
  const image = graphic(CustomGraphicsNameType.Image, 'image')
  const slot = (mapping?: unknown): any => ({
    name: 'nodeImageChart1',
    defaultValue: none,
    bypassMap: new Map(),
    mapping,
  })
  const continuous = (vpValues: CustomGraphicsType[]): unknown => {
    const point = (vpValue: CustomGraphicsType, value: number) => ({
      value,
      vpValue,
      inclusive: true,
    })
    const points = vpValues.map((v, i) => point(v, i))
    return {
      type: 'continuous',
      attribute: 'weight',
      min: points[0],
      max: points[points.length - 1],
      controlPoints: points,
      ltMinVpValue: vpValues[0],
      gtMaxVpValue: vpValues[vpValues.length - 1],
    }
  }

  it('is false when no value is a gradient', () => {
    expect(slotHoldsGradient(slot(continuous([none, image])))).toBe(false)
  })

  it('finds a gradient in a continuous mapping', () => {
    for (const name of [
      CustomGraphicsNameType.LinearGradient,
      CustomGraphicsNameType.RadialGradient,
    ]) {
      expect(slotHoldsGradient(slot(continuous([none, graphic(name)])))).toBe(
        true,
      )
    }
  })

  it('finds a gradient below the lowest threshold of a continuous mapping', () => {
    const mapping = {
      ...(continuous([none, image]) as object),
      ltMinVpValue: graphic(CustomGraphicsNameType.LinearGradient),
    }
    expect(slotHoldsGradient(slot(mapping))).toBe(true)
  })
})

describe('slotHoldsImage', () => {
  const none = graphic(CustomGraphicsNameType.None)
  const pie = graphic(CustomGraphicsNameType.PieChart)
  const image = graphic(CustomGraphicsNameType.Image, 'image')
  const slot = (
    defaultValue: CustomGraphicsType,
    bypasses: CustomGraphicsType[] = [],
    mapping?: unknown,
  ): any => ({
    name: 'nodeImageChart1',
    defaultValue,
    bypassMap: new Map(bypasses.map((value, i) => [`n${i}`, value])),
    mapping,
  })

  it('is false for a slot of charts and gradients', () => {
    const linear = graphic(CustomGraphicsNameType.LinearGradient)
    expect(slotHoldsImage(slot(none))).toBe(false)
    expect(slotHoldsImage(slot(pie, [linear]))).toBe(false)
  })

  it('finds an image default, bypass or discrete mapping value', () => {
    expect(slotHoldsImage(slot(image))).toBe(true)
    expect(slotHoldsImage(slot(none, [pie, image]))).toBe(true)
    const discrete = {
      type: 'discrete',
      attribute: 'kind',
      defaultValue: none,
      vpValueMap: new Map([
        ['a', pie],
        ['b', image],
      ]),
    }
    expect(slotHoldsImage(slot(none, [], discrete))).toBe(true)
  })

  it('counts an SVG image as an image', () => {
    const svg = graphic(CustomGraphicsNameType.SVGImage, 'image')
    expect(slotHoldsImage(slot(svg))).toBe(true)
  })

  it('treats a passthrough mapping as reading image URLs', () => {
    const passthrough = { type: 'passthrough', attribute: 'url' }
    expect(slotHoldsImage(slot(none, [], passthrough))).toBe(true)
  })
})

describe('customGraphicsKind', () => {
  it('names every Desktop custom graphics class', () => {
    expect(customGraphicsKind(graphic(CustomGraphicsNameType.PieChart))).toBe(
      'pie',
    )
    expect(customGraphicsKind(graphic(CustomGraphicsNameType.RingChart))).toBe(
      'ring',
    )
    expect(customGraphicsKind(graphic(CustomGraphicsNameType.BarChart))).toBe(
      'bar',
    )
    expect(customGraphicsKind(graphic(CustomGraphicsNameType.BoxChart))).toBe(
      'box',
    )
    expect(
      customGraphicsKind(graphic(CustomGraphicsNameType.HeatMapChart)),
    ).toBe('heatMap')
    expect(customGraphicsKind(graphic(CustomGraphicsNameType.LineChart))).toBe(
      'line',
    )
    expect(
      customGraphicsKind(graphic(CustomGraphicsNameType.LinearGradient)),
    ).toBe('linearGradient')
    expect(
      customGraphicsKind(graphic(CustomGraphicsNameType.RadialGradient)),
    ).toBe('radialGradient')
    expect(
      customGraphicsKind(graphic(CustomGraphicsNameType.Image, 'image')),
    ).toBe('image')
    expect(
      customGraphicsKind(graphic(CustomGraphicsNameType.SVGImage, 'image')),
    ).toBe('image')
    expect(
      customGraphicsKind(graphic(CustomGraphicsNameType.None, 'none')),
    ).toBe('none')
    expect(
      customGraphicsKind(graphic('org.cytoscape.cg.model.NullCustomGraphics')),
    ).toBe('none')
  })

  it('keeps an unlisted class as unknown, or image when typed image', () => {
    expect(customGraphicsKind(graphic('org.example.Sparkline'))).toBe('unknown')
    expect(customGraphicsKind(graphic('org.example.Icon', 'image'))).toBe(
      'image',
    )
  })

  it('lists the six chart kinds', () => {
    expect([...CHART_KINDS].sort()).toEqual(
      ['bar', 'box', 'heatMap', 'line', 'pie', 'ring'].sort(),
    )
  })
})

describe('chartSeries', () => {
  it('makes one series per list column', () => {
    const series = chartSeries(
      { cy_dataColumns: ['expr', 'counts'] },
      columns,
      { expr: [1.5, -2, 3], counts: [4, 5] },
    )
    expect(series).toEqual([
      [1.5, -2, 3],
      [4, 5],
    ])
  })

  it('gives an empty series for a missing list cell', () => {
    expect(chartSeries({ cy_dataColumns: ['expr'] }, columns, {})).toEqual([[]])
  })

  it('groups scalar columns into one series with NaN for absent cells', () => {
    const series = chartSeries(
      { cy_dataColumns: ['expr', 'a', 'b'] },
      columns,
      { expr: [7], a: 2 },
    )
    expect(series).toHaveLength(2)
    expect(series[0]).toEqual([7])
    expect(series[1][0]).toBe(2)
    expect(series[1][1]).toBeNaN()
  })

  it('places the scalar series where its first column stands', () => {
    expect(
      chartSeries({ cy_dataColumns: ['a', 'expr', 'b'] }, columns, {
        a: 1,
        b: 3,
        expr: [9, 8],
      }),
    ).toEqual([
      [1, 3],
      [9, 8],
    ])
  })

  it('skips missing and non-numeric columns', () => {
    expect(
      chartSeries({ cy_dataColumns: ['nope', 'label', 'a'] }, columns, {
        a: 5,
        label: 'x',
      }),
    ).toEqual([[5]])
  })

  it('uses a non-empty cy_values as the only series', () => {
    const properties = { cy_values: [3, 4], cy_dataColumns: ['a'] }
    expect(chartSeries(properties, columns, { a: 1 })).toEqual([[3, 4]])
    expect(chartColumns(properties)).toEqual([])
    expect(chartColumns({ cy_values: [], cy_dataColumns: ['a'] })).toEqual([
      'a',
    ])
  })
})

describe('chartLabels', () => {
  const labelColumns: Column[] = [
    ...columns,
    { name: 'names', type: 'list_of_string' },
  ]

  it('reads item and domain labels from list columns', () => {
    expect(
      chartLabels(
        { cy_itemLabelsColumn: 'names', cy_domainLabelsColumn: 'counts' },
        labelColumns,
        { names: ['p', 'q'], counts: [1, 2] },
      ),
    ).toEqual({ itemLabels: ['p', 'q'], domainLabels: ['1', '2'] })
  })

  it('gives no labels for an absent property, a missing or scalar column', () => {
    expect(
      chartLabels(
        { cy_itemLabelsColumn: 'nope', cy_domainLabelsColumn: 'label' },
        labelColumns,
        { label: 'x' },
      ),
    ).toEqual({ itemLabels: undefined, domainLabels: undefined })
    expect(chartLabels({}, labelColumns, {})).toEqual({
      itemLabels: undefined,
      domainLabels: undefined,
    })
  })
})
