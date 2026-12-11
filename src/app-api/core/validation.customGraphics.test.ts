// validation.ts reaches dexie-observable through the stores, which needs the
// jsdom `self` global, so this file cannot run in the node environment.
import { describe, expect, it } from 'vitest'

import {
  AnchorType,
  CustomGraphicsNameType,
} from '../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { VisualPropertyValueTypeName } from '../../models/VisualStyleModel/VisualPropertyValueTypeName'
import { StyleCodes } from '../types'
import { validateVisualPropertyValue } from './validation'

const graphic = (value: unknown) =>
  validateVisualPropertyValue(
    'nodeImageChart1',
    VisualPropertyValueTypeName.CustomGraphic,
    value,
  )

const position = (value: unknown) =>
  validateVisualPropertyValue(
    'nodeImageChartPosition1',
    VisualPropertyValueTypeName.CustomGraphicPosition,
    value,
  )

const N = CustomGraphicsNameType

/** One well-formed value per custom graphics type (12 in all). */
const VALID_GRAPHICS: Array<[string, unknown]> = [
  [
    'PieChart',
    {
      type: 'chart',
      name: N.PieChart,
      properties: {
        cy_range: [0, 1],
        cy_colorScheme: 'CUSTOM',
        cy_colors: ['#ff0000', '#00ff00'],
        cy_dataColumns: ['a', 'b'],
      },
    },
  ],
  [
    'RingChart',
    {
      type: 'chart',
      name: N.RingChart,
      properties: {
        cy_range: [0, 1],
        cy_colorScheme: 'CUSTOM',
        cy_holeSize: 0.4,
        cy_colors: ['#ff0000', '#00ff00'],
        cy_dataColumns: ['a', 'b'],
      },
    },
  ],
  [
    'BarChart',
    {
      type: 'chart',
      name: N.BarChart,
      properties: {
        cy_type: 'HEAT_STRIPS',
        cy_separation: 0.1,
        cy_dataColumns: ['a', 'b'],
      },
    },
  ],
  [
    'BoxChart',
    { type: 'chart', name: N.BoxChart, properties: { cy_dataColumns: ['a'] } },
  ],
  [
    'HeatMapChart',
    {
      type: 'chart',
      name: N.HeatMapChart,
      properties: { cy_dataColumns: ['a'], cy_orientation: 'HORIZONTAL' },
    },
  ],
  [
    'LineChart',
    {
      type: 'chart',
      name: N.LineChart,
      properties: { cy_values: [1, 2, 3], cy_lineWidth: 2 },
    },
  ],
  [
    'LinearGradient',
    {
      type: 'chart',
      name: N.LinearGradient,
      properties: {
        cy_gradientFractions: [0, 1],
        cy_gradientColors: ['#000000', '#ffffff'],
        cy_angle: 90,
      },
    },
  ],
  [
    'RadialGradient',
    {
      type: 'chart',
      name: N.RadialGradient,
      properties: {
        cy_gradientFractions: [0, 1],
        cy_gradientColors: ['#000000', '#ffffff'],
        cy_center: { x: 0.5, y: 0.5 },
        cy_radius: 1,
      },
    },
  ],
  [
    'Image',
    {
      type: 'image',
      name: N.Image,
      properties: { url: 'https://example.org/a.png' },
    },
  ],
  [
    'SVGImage',
    {
      type: 'image',
      name: N.SVGImage,
      properties: { url: 'https://example.org/a.svg', tag: 't', id: 3 },
    },
  ],
  ['None', { type: 'none', name: N.None, properties: {} }],
  [
    'a class this build does not know',
    {
      type: 'chart',
      name: 'org.example.app.SparklineChart',
      properties: { anything: [1, { nested: true }] },
    },
  ],
]

describe('custom graphics values (CX2 VP9)', () => {
  it.each(VALID_GRAPHICS)('accepts %s', (_label, value) => {
    expect(graphic(value)).toBeUndefined()
  })

  it.each<[string, unknown]>([
    ['a non-object', 'org.cytoscape.PieChart'],
    ['an array', []],
    ['an unknown type', { type: 'hologram', name: N.None, properties: {} }],
    ['a missing name', { type: 'chart', properties: {} }],
    ['an empty name', { type: 'chart', name: '', properties: {} }],
    ['missing properties', { type: 'chart', name: N.PieChart }],
    ['array properties', { type: 'chart', name: N.PieChart, properties: [] }],
    [
      'a chart name with the image type',
      { type: 'image', name: N.BarChart, properties: {} },
    ],
    [
      'a gradient name with the image type',
      { type: 'image', name: N.LinearGradient, properties: {} },
    ],
    [
      'an image name with the chart type',
      { type: 'chart', name: N.Image, properties: { url: 'x' } },
    ],
    [
      'the none type with a chart name',
      { type: 'none', name: N.PieChart, properties: {} },
    ],
    [
      'the none type with an unknown name',
      { type: 'none', name: 'org.example.Thing', properties: {} },
    ],
    [
      'the none name with the chart type',
      { type: 'chart', name: N.None, properties: {} },
    ],
    [
      'an image without a url',
      { type: 'image', name: N.Image, properties: {} },
    ],
    [
      'an image with a non-string url',
      { type: 'image', name: N.SVGImage, properties: { url: 42 } },
    ],
    [
      'cy_dataColumns that is not an array',
      { type: 'chart', name: N.BarChart, properties: { cy_dataColumns: 'a' } },
    ],
    [
      'cy_dataColumns with a non-string entry',
      {
        type: 'chart',
        name: N.LineChart,
        properties: { cy_dataColumns: ['a', 1] },
      },
    ],
    [
      'cy_values with a non-number entry',
      { type: 'chart', name: N.BoxChart, properties: { cy_values: [1, 'x'] } },
    ],
    [
      'cy_values with a non-finite entry',
      { type: 'chart', name: N.BoxChart, properties: { cy_values: [NaN] } },
    ],
    [
      'cy_colors with a non-string entry',
      { type: 'chart', name: N.PieChart, properties: { cy_colors: [0xff] } },
    ],
    [
      'cy_range that is not a pair',
      { type: 'chart', name: N.HeatMapChart, properties: { cy_range: [0] } },
    ],
    [
      'cy_range with a non-number bound',
      {
        type: 'chart',
        name: N.HeatMapChart,
        properties: { cy_range: [0, '1'] },
      },
    ],
    [
      'an unknown bar chart cy_type',
      { type: 'chart', name: N.BarChart, properties: { cy_type: 'SIDEWAYS' } },
    ],
    [
      'cy_gradientFractions with a non-number entry',
      {
        type: 'chart',
        name: N.LinearGradient,
        properties: { cy_gradientFractions: ['0', 1] },
      },
    ],
    [
      'cy_gradientColors that is not an array',
      {
        type: 'chart',
        name: N.RadialGradient,
        properties: { cy_gradientColors: '#000000' },
      },
    ],
    [
      'a radial gradient cy_center without numeric x and y',
      {
        type: 'chart',
        name: N.RadialGradient,
        properties: { cy_center: { x: 0.5 } },
      },
    ],
  ])('rejects %s', (_label, value) => {
    const result = graphic(value)
    expect(result?.success).toBe(false)
    expect(result?.error.code).toBe(StyleCodes.INVALID_CUSTOM_GRAPHICS.code)
    expect(result?.error.severity).toBe('error')
    expect(result?.error.message).toContain('nodeImageChart1')
  })
})

// 1.0.0-beta.5 stored these three values unchanged. The changelog for
// 1.0.0-beta.6 lists each as a breaking change with its migration.
describe('custom graphics values 1.0.0-beta.5 accepted', () => {
  it.each<[string, unknown, string]>([
    [
      'cy_values of numeric strings',
      {
        type: 'chart',
        name: N.PieChart,
        properties: { cy_values: ['1', '2'] },
      },
      'properties.cy_values must be an array of finite numbers',
    ],
    [
      'nested cy_values',
      { type: 'chart', name: N.PieChart, properties: { cy_values: [[1, 2]] } },
      'properties.cy_values must be an array of finite numbers',
    ],
    [
      'an image without a url',
      { type: 'image', name: N.Image, properties: {} },
      'properties.url must be a string',
    ],
  ])('rejects %s and names the rule', (_label, value, rule) => {
    const result = graphic(value)
    expect(result?.success).toBe(false)
    expect(result?.error.code).toBe(StyleCodes.INVALID_CUSTOM_GRAPHICS.code)
    expect(result?.error.message).toContain(rule)
  })
})

describe('custom graphics position values (CX2 VP10)', () => {
  const base = {
    JUSTIFICATION: 'center',
    MARGIN_X: 0,
    MARGIN_Y: 0,
    ENTITY_ANCHOR: 'C',
    GRAPHICS_ANCHOR: 'C',
  }
  const ANCHORS = Object.values(AnchorType)

  it('knows nine anchors', () => {
    expect(ANCHORS).toHaveLength(9)
  })

  it.each(ANCHORS)('accepts %s as the node anchor', (anchor) => {
    expect(position({ ...base, ENTITY_ANCHOR: anchor })).toBeUndefined()
  })

  it.each(ANCHORS)('accepts %s as the graphic anchor', (anchor) => {
    expect(position({ ...base, GRAPHICS_ANCHOR: anchor })).toBeUndefined()
  })

  it.each<[string, unknown]>([
    ['a non-object', 'NE'],
    ['an unknown anchor', { ...base, ENTITY_ANCHOR: 'NNE' }],
    ['a lower-case anchor', { ...base, GRAPHICS_ANCHOR: 'ne' }],
    ['a reversed corner', { ...base, GRAPHICS_ANCHOR: 'EN' }],
    ['a missing anchor', { ...base, ENTITY_ANCHOR: undefined }],
    ['an unknown justification', { ...base, JUSTIFICATION: 'top' }],
    ['a non-finite margin', { ...base, MARGIN_X: Infinity }],
    ['a string margin', { ...base, MARGIN_Y: '4' }],
  ])('rejects %s', (_label, value) => {
    const result = position(value)
    expect(result?.success).toBe(false)
    expect(result?.error.code).toBe(
      StyleCodes.INVALID_CUSTOM_GRAPHICS_POSITION.code,
    )
    expect(result?.error.message).toContain('nodeImageChartPosition1')
  })

  it('names the nine anchors in the error message', () => {
    const result = position({ ...base, ENTITY_ANCHOR: 'Q' })
    expect(result?.error.message).toContain('C, N, S, E, W, NE, NW, SE, SW')
  })
})
