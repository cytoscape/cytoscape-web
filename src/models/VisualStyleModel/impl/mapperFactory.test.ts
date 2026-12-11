// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { logUi } from '../../../debug'
import { ValueTypeName } from '../../TableModel'
import { ContinuousMappingFunction } from '../VisualMappingFunction/ContinuousMappingFunction'
import { DiscreteMappingFunction } from '../VisualMappingFunction/DiscreteMappingFunction'
import { MappingFunctionType } from '../VisualMappingFunction/MappingFunctionType'
import { PassthroughMappingFunction } from '../VisualMappingFunction/PassthroughMappingFunction'
import { Mapper } from '../VisualMappingFunction/Mapper'
import { VisualPropertyValueTypeName } from '../VisualPropertyValueTypeName'
import {
  createContinuousMapper,
  createDiscreteMapper,
  createPassthroughMapper,
} from './mapperFactory'

// to run these: npx jest src/models/VisualStyleModel/impl/mapperFactory.test.ts

describe('MapperFactory', () => {
  describe('createDiscreteMapper', () => {
    it('should create a mapper that returns mapped values', () => {
      const vpValueMap = new Map([
        ['type1', '#FF0000'],
        ['type2', '#00FF00'],
        ['type3', '#0000FF'],
      ])

      const mapping: DiscreteMappingFunction = {
        type: MappingFunctionType.Discrete,
        attribute: 'type',
        vpValueMap,
        visualPropertyType: VisualPropertyValueTypeName.Color,
        defaultValue: '#CCCCCC',
        attributeType: ValueTypeName.String,
      }

      const mapper = createDiscreteMapper(mapping)

      expect(mapper('type1')).toBe('#FF0000')
      expect(mapper('type2')).toBe('#00FF00')
      expect(mapper('type3')).toBe('#0000FF')
    })

    it('should return default value for unmapped values', () => {
      const vpValueMap = new Map([['type1', '#FF0000']])

      const mapping: DiscreteMappingFunction = {
        type: MappingFunctionType.Discrete,
        attribute: 'type',
        vpValueMap,
        visualPropertyType: VisualPropertyValueTypeName.Color,
        defaultValue: '#CCCCCC',
        attributeType: ValueTypeName.String,
      }

      const mapper = createDiscreteMapper(mapping)

      expect(mapper('unmapped')).toBe('#CCCCCC')
      expect(mapper('type2')).toBe('#CCCCCC')
    })

    it('should handle numeric values', () => {
      const vpValueMap = new Map([
        [1, 10],
        [2, 20],
        [3, 30],
      ])

      const mapping: DiscreteMappingFunction = {
        type: MappingFunctionType.Discrete,
        attribute: 'score',
        vpValueMap,
        visualPropertyType: VisualPropertyValueTypeName.Number,
        defaultValue: 5,
        attributeType: ValueTypeName.Integer,
      }

      const mapper = createDiscreteMapper(mapping)

      expect(mapper(1)).toBe(10)
      expect(mapper(2)).toBe(20)
      expect(mapper(3)).toBe(30)
      expect(mapper(4)).toBe(5) // default
    })

    it('should handle boolean values', () => {
      const vpValueMap = new Map([
        [true, '#FF0000'],
        [false, '#00FF00'],
      ])

      const mapping: DiscreteMappingFunction = {
        type: MappingFunctionType.Discrete,
        attribute: 'isActive',
        vpValueMap,
        visualPropertyType: VisualPropertyValueTypeName.Color,
        defaultValue: '#CCCCCC',
        attributeType: ValueTypeName.Boolean,
      }

      const mapper = createDiscreteMapper(mapping)

      expect(mapper(true)).toBe('#FF0000')
      expect(mapper(false)).toBe('#00FF00')
    })

    // CW-659: a discrete mapping keyed on a list attribute (e.g. list_of_string)
    // must key off the first element of the list, matching Cytoscape Desktop.
    it('should use the first element of a list attribute value', () => {
      const vpValueMap = new Map<string, string>([
        ['pp', 'diamond'],
        ['pd', 'ellipse'],
      ])

      const mapping: DiscreteMappingFunction = {
        type: MappingFunctionType.Discrete,
        attribute: 'Interactor Type',
        vpValueMap,
        visualPropertyType: VisualPropertyValueTypeName.NodeShape,
        defaultValue: 'rectangle',
        attributeType: ValueTypeName.ListString,
      }

      const mapper = createDiscreteMapper(mapping)

      expect(mapper(['pp', 'pd'])).toBe('diamond')
      expect(mapper(['pd'])).toBe('ellipse')
      // Unmapped first element falls back to the default
      expect(mapper(['unknown', 'pp'])).toBe('rectangle')
      // Empty list falls back to the default
      expect(mapper([])).toBe('rectangle')
    })
  })

  describe('createPassthroughMapper', () => {
    it('should create a mapper that passes through string values', () => {
      const mapping: PassthroughMappingFunction = {
        type: MappingFunctionType.Passthrough,
        attribute: 'name',
        visualPropertyType: VisualPropertyValueTypeName.String,
        defaultValue: '',
        attributeType: ValueTypeName.String,
      }

      const mapper = createPassthroughMapper(mapping)

      expect(mapper('test')).toBe('test')
      expect(mapper('value')).toBe('value')
    })

    it('should return value when provided', () => {
      const mapping: PassthroughMappingFunction = {
        type: MappingFunctionType.Passthrough,
        attribute: 'name',
        visualPropertyType: VisualPropertyValueTypeName.String,
        defaultValue: 'default',
        attributeType: ValueTypeName.String,
      }

      const mapper = createPassthroughMapper(mapping)

      expect(mapper('test')).toBe('test')
      expect(mapper('value')).toBe('value')
    })

    it('should handle numeric passthrough', () => {
      const mapping: PassthroughMappingFunction = {
        type: MappingFunctionType.Passthrough,
        attribute: 'score',
        visualPropertyType: VisualPropertyValueTypeName.Number,
        defaultValue: 0,
        attributeType: ValueTypeName.Double,
      }

      const mapper = createPassthroughMapper(mapping)

      expect(mapper(10.5)).toBe(10.5)
      expect(mapper(20)).toBe(20)
    })

    it('should normalize visibility values', () => {
      const mapping: PassthroughMappingFunction = {
        type: MappingFunctionType.Passthrough,
        attribute: 'visibility',
        visualPropertyType: VisualPropertyValueTypeName.Visibility,
        defaultValue: 'element',
        attributeType: ValueTypeName.String,
      }

      const mapper = createPassthroughMapper(mapping)

      // Should normalize boolean values
      expect(mapper(true)).toBe('element')
      expect(mapper(false)).toBe('none')

      // Should normalize string boolean values
      expect(mapper('true')).toBe('element')
      expect(mapper('false')).toBe('none')
    })

    describe('CustomGraphic Passthrough', () => {
      let mapping: PassthroughMappingFunction
      let mapper: Mapper

      beforeEach(() => {
        mapping = {
          type: MappingFunctionType.Passthrough,
          attribute: 'image',
          visualPropertyType: VisualPropertyValueTypeName.CustomGraphic,
          defaultValue: { type: 'none', name: 'none', properties: {} } as any,
          attributeType: ValueTypeName.String,
        }
        mapper = createPassthroughMapper(mapping)
      })

      it('should parse HTTP/HTTPS URLs to images', () => {
        const url1 = 'https://example.com/img.png'
        const url2 = 'http://example.com/img.png'
        expect(mapper(url1)).toMatchObject({
          type: 'image',
          properties: { url: url1 },
        })
        expect(mapper(url2)).toMatchObject({
          type: 'image',
          properties: { url: url2 },
        })
      })

      it('should parse data URIs to images', () => {
        const dataUri = 'data:image/png;base64,iVBOR...'
        expect(mapper(dataUri)).toMatchObject({
          type: 'image',
          properties: { url: dataUri },
        })
      })

      it('should parse raw SVGs to images with data URI', () => {
        const svg = '<svg><rect/></svg>'
        const expectedUri = 'data:image/svg+xml,' + encodeURIComponent(svg)
        expect(mapper(svg)).toMatchObject({
          type: 'image',
          properties: { url: expectedUri },
        })
      })

      it('should parse SVGs with leading whitespace', () => {
        const svg = '  <svg><rect/></svg>  '
        const expectedUri =
          'data:image/svg+xml,' + encodeURIComponent('<svg><rect/></svg>')
        expect(mapper(svg)).toMatchObject({
          type: 'image',
          properties: { url: expectedUri },
        })
      })

      it('should reject file: URLs and return default', () => {
        const result = mapper('file:/Users/foo/img.png')
        expect(result).toEqual(mapping.defaultValue)
      })

      it('should reject blob: URLs and return default', () => {
        const result = mapper('blob:http://localhost/abc-123')
        expect(result).toEqual(mapping.defaultValue)
      })

      it('should wrap bare base64 PNG bytes as a bitmap image', () => {
        const raw =
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
        expect(mapper(raw)).toMatchObject({
          type: 'image',
          name: 'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
          properties: { url: `data:image/png;base64,${raw}` },
        })
      })

      it('should return default for valid base64 with no image magic', () => {
        expect(mapper('aGVsbG8=')).toEqual(mapping.defaultValue)
      })

      it('should parse valid pie JSON to pie chart', () => {
        const json = '{"cy_dataColumns":["a"],"cy_colors":["#f00"]}'
        expect(mapper(json)).toMatchObject({
          type: 'chart',
          name: 'org.cytoscape.PieChart',
          properties: { cy_dataColumns: ['a'] },
        })
      })

      it('should parse valid ring JSON to ring chart', () => {
        const json =
          '{"cy_dataColumns":["a"],"cy_colors":["#f00"],"cy_holeSize":0.4}'
        expect(mapper(json)).toMatchObject({
          type: 'chart',
          name: 'org.cytoscape.RingChart',
          properties: { cy_holeSize: 0.4 },
        })
      })

      it('should return default for malformed JSON', () => {
        expect(mapper('{ broken json')).toEqual(mapping.defaultValue)
      })

      it('should return default for valid JSON but wrong shape', () => {
        expect(mapper('{"foo":"bar"}')).toEqual(mapping.defaultValue)
      })

      // Cytoscape Desktop writes a chart or gradient into a String column as
      // `<class>:<json>`.
      describe('Desktop class-prefixed JSON', () => {
        const chartJson = '{"cy_dataColumns":["a","b"],"cy_colors":["#f00"]}'
        const gradientJson =
          '{"cy_gradientFractions":[0,1],"cy_gradientColors":["#f00","#00f"]}'

        afterEach(() => {
          vi.restoreAllMocks()
        })

        it.each([
          ['org.cytoscape.BarChart', chartJson],
          ['org.cytoscape.BoxChart', chartJson],
          ['org.cytoscape.HeatMapChart', chartJson],
          ['org.cytoscape.LineChart', chartJson],
          ['org.cytoscape.PieChart', chartJson],
          ['org.cytoscape.RingChart', chartJson],
          ['org.cytoscape.LinearGradient', gradientJson],
          ['org.cytoscape.RadialGradient', gradientJson],
        ])('should map %s to that class', (name, json) => {
          const warn = vi.spyOn(logUi, 'warn').mockImplementation(() => {})
          expect(mapper(`${name}:${json}`)).toEqual({
            type: 'chart',
            name,
            properties: JSON.parse(json),
          })
          expect(warn).not.toHaveBeenCalled()
        })

        it('should keep the class when the JSON has pie fields', () => {
          const json =
            '{"cy_dataColumns":["a"],"cy_colors":["#f00"],"cy_holeSize":0.4,"cy_type":"STACKED"}'
          expect(mapper(`org.cytoscape.BarChart:${json}`)).toMatchObject({
            name: 'org.cytoscape.BarChart',
            properties: { cy_type: 'STACKED' },
          })
        })

        it('should accept whitespace around the class and the JSON', () => {
          expect(
            mapper(`  org.cytoscape.LineChart: ${chartJson}  `),
          ).toMatchObject({ type: 'chart', name: 'org.cytoscape.LineChart' })
        })

        it('should warn and return default for an unknown class', () => {
          const warn = vi.spyOn(logUi, 'warn').mockImplementation(() => {})
          expect(mapper(`org.cytoscape.DonutChart:${chartJson}`)).toEqual(
            mapping.defaultValue,
          )
          expect(warn).toHaveBeenCalledTimes(1)
        })

        it('should warn and return default for an image class', () => {
          const warn = vi.spyOn(logUi, 'warn').mockImplementation(() => {})
          expect(
            mapper(
              'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics:{"url":"https://example.com/a.png"}',
            ),
          ).toEqual(mapping.defaultValue)
          expect(warn).toHaveBeenCalledTimes(1)
        })

        it('should warn and return default for bad JSON', () => {
          const warn = vi.spyOn(logUi, 'warn').mockImplementation(() => {})
          expect(mapper('org.cytoscape.BarChart:{ broken json')).toEqual(
            mapping.defaultValue,
          )
          expect(warn).toHaveBeenCalledTimes(1)
        })

        it('should warn and return default for JSON that is not an object', () => {
          const warn = vi.spyOn(logUi, 'warn').mockImplementation(() => {})
          expect(mapper('org.cytoscape.BarChart:[1,2]')).toEqual(
            mapping.defaultValue,
          )
          expect(mapper('org.cytoscape.BarChart:null')).toEqual(
            mapping.defaultValue,
          )
          expect(warn).toHaveBeenCalledTimes(2)
        })

        it('should warn for malformed bare JSON', () => {
          const warn = vi.spyOn(logUi, 'warn').mockImplementation(() => {})
          expect(mapper('{ broken json')).toEqual(mapping.defaultValue)
          expect(warn).toHaveBeenCalledTimes(1)
        })

        it('should stay silent for an ordinary string with a colon', () => {
          const warn = vi.spyOn(logUi, 'warn').mockImplementation(() => {})
          expect(mapper('note: nothing here')).toEqual(mapping.defaultValue)
          expect(warn).not.toHaveBeenCalled()
        })
      })

      it('should return default for empty string', () => {
        expect(mapper('')).toEqual(mapping.defaultValue)
      })

      it('should return default for null/undefined', () => {
        expect(mapper(null as any)).toEqual(mapping.defaultValue)
        expect(mapper(undefined as any)).toEqual(mapping.defaultValue)
      })

      it('should return default for unrecognized strings', () => {
        expect(mapper('not-a-url')).toEqual(mapping.defaultValue)
      })

      // Cytoscape Desktop uses a different custom-graphics factory for vector (SVG)
      // vs. raster images. The mapper must pick the right class from the content so
      // the graphic round-trips to Desktop instead of rendering as a "?" placeholder.
      it('should label raster URLs as the bitmap image class', () => {
        expect(mapper('https://example.com/img.png')).toMatchObject({
          name: 'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
        })
        expect(mapper('data:image/png;base64,iVBOR...')).toMatchObject({
          name: 'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
        })
      })

      it('should label SVG content as the SVG image class', () => {
        expect(mapper('<svg><rect/></svg>')).toMatchObject({
          name: 'org.cytoscape.ding.customgraphics.image.SVGCustomGraphics',
        })
        expect(mapper('https://example.com/icon.svg')).toMatchObject({
          name: 'org.cytoscape.ding.customgraphics.image.SVGCustomGraphics',
        })
        expect(mapper('data:image/svg+xml,%3Csvg%3E%3C/svg%3E')).toMatchObject({
          name: 'org.cytoscape.ding.customgraphics.image.SVGCustomGraphics',
        })
      })
    })

    // CW-517: passthrough mappings on node shape / edge line type authored in
    // Desktop use non-canonical value casing; the mapper should reconcile them.
    it('should normalize node shape passthrough values', () => {
      const mapping: PassthroughMappingFunction = {
        type: MappingFunctionType.Passthrough,
        attribute: 'shape',
        visualPropertyType: VisualPropertyValueTypeName.NodeShape,
        defaultValue: 'rectangle',
        attributeType: ValueTypeName.String,
      }

      const mapper = createPassthroughMapper(mapping)

      expect(mapper('Diamond')).toBe('diamond')
      expect(mapper('Round Rectangle')).toBe('round-rectangle')
      expect(mapper('ellipse')).toBe('ellipse')
    })

    it('should normalize edge line type passthrough values', () => {
      const mapping: PassthroughMappingFunction = {
        type: MappingFunctionType.Passthrough,
        attribute: 'lineStyle',
        visualPropertyType: VisualPropertyValueTypeName.EdgeLine,
        defaultValue: 'solid',
        attributeType: ValueTypeName.String,
      }

      const mapper = createPassthroughMapper(mapping)

      expect(mapper('Dashed')).toBe('dashed')
      expect(mapper('DOTTED')).toBe('dotted')
      expect(mapper('EQUAL_DASH')).toBe('dashed')
    })
  })

  describe('createContinuousMapper', () => {
    it('should create a mapper for color mappings', () => {
      const mapping: ContinuousMappingFunction = {
        type: MappingFunctionType.Continuous,
        attribute: 'score',
        visualPropertyType: VisualPropertyValueTypeName.Color,
        defaultValue: '#CCCCCC',
        attributeType: ValueTypeName.Double,
        min: {
          value: 0,
          vpValue: '#0000FF',
          inclusive: true,
        },
        max: {
          value: 100,
          vpValue: '#FF0000',
          inclusive: true,
        },
        controlPoints: [{ value: 50, vpValue: '#00FF00' }],
        ltMinVpValue: '#0000FF',
        gtMaxVpValue: '#FF0000',
      }

      const mapper = createContinuousMapper(mapping)

      expect(mapper).toBeDefined()
      expect(typeof mapper(0)).toBe('string')
    })

    it('should create a mapper for number mappings', () => {
      const mapping: ContinuousMappingFunction = {
        type: MappingFunctionType.Continuous,
        attribute: 'score',
        visualPropertyType: VisualPropertyValueTypeName.Number,
        defaultValue: 10,
        attributeType: ValueTypeName.Double,
        min: {
          value: 0,
          vpValue: 5,
          inclusive: true,
        },
        max: {
          value: 100,
          vpValue: 50,
          inclusive: true,
        },
        controlPoints: [{ value: 50, vpValue: 25 }],
        ltMinVpValue: 5,
        gtMaxVpValue: 50,
      }

      const mapper = createContinuousMapper(mapping)

      expect(mapper).toBeDefined()
      expect(typeof mapper(0)).toBe('number')
    })

    it('should map values correctly with control points', () => {
      const mapping: ContinuousMappingFunction = {
        type: MappingFunctionType.Continuous,
        attribute: 'score',
        visualPropertyType: VisualPropertyValueTypeName.Number,
        defaultValue: 10,
        attributeType: ValueTypeName.Double,
        min: {
          value: 0,
          vpValue: 5,
          inclusive: true,
        },
        max: {
          value: 100,
          vpValue: 50,
          inclusive: true,
        },
        controlPoints: [
          { value: 25, vpValue: 15 },
          { value: 75, vpValue: 35 },
        ],
        ltMinVpValue: 5,
        gtMaxVpValue: 50,
      }

      const mapper = createContinuousMapper(mapping)

      // Test with a value within range
      const result = mapper(50)
      expect(result).toBeDefined()
      expect(typeof result).toBe('number')
      // Test with value below min
      expect(mapper(-10)).toBe(5)
      // Test with value above max
      expect(mapper(150)).toBe(50)
    })

    // CW-569: continuous mappings on discrete-valued VPs (e.g. edge line type)
    // must apply a step function instead of returning the default value.
    it('applies a step function for discrete-valued visual properties', () => {
      const mapping: ContinuousMappingFunction = {
        type: MappingFunctionType.Continuous,
        attribute: 'weight',
        visualPropertyType: VisualPropertyValueTypeName.EdgeLine,
        defaultValue: 'solid',
        attributeType: ValueTypeName.Double,
        min: { value: 0, vpValue: 'solid', inclusive: false },
        max: { value: 100, vpValue: 'dashed', inclusive: false },
        controlPoints: [
          { value: 0, vpValue: 'solid' },
          { value: 50, vpValue: 'dotted' },
          { value: 100, vpValue: 'dashed' },
        ],
        ltMinVpValue: 'solid',
        gtMaxVpValue: 'dashed',
      }

      const mapper = createContinuousMapper(mapping)

      expect(mapper(0)).toBe('solid')
      expect(mapper(25)).toBe('solid') // below the 50 threshold
      expect(mapper(50)).toBe('dotted') // reaches the 50 threshold
      expect(mapper(75)).toBe('dotted') // between 50 and 100
      expect(mapper(100)).toBe('dashed')
      // out of range uses lt/gt values
      expect(mapper(-5)).toBe('solid')
      expect(mapper(200)).toBe('dashed')
    })
  })

  // REVIEW.md R2-20 (mapper half): `attrValue !== undefined` let null
  // through — `null < min` coerces null to 0, returning ltMinVpValue
  // instead of the default; NaN fell through every comparison into the d3
  // scale, which returned undefined as a "visual property value".
  describe('continuous mapper missing-value handling (regression: R2-20)', () => {
    const mapping: ContinuousMappingFunction = {
      type: MappingFunctionType.Continuous,
      attribute: 'score',
      visualPropertyType: VisualPropertyValueTypeName.Number,
      defaultValue: 99,
      attributeType: ValueTypeName.Double,
      min: { value: 10, vpValue: 1, inclusive: true },
      max: { value: 100, vpValue: 50, inclusive: true },
      controlPoints: [{ value: 50, vpValue: 25 }],
      ltMinVpValue: 1,
      gtMaxVpValue: 50,
    }

    it('maps null to the default value, not ltMinVpValue', () => {
      const mapper = createContinuousMapper(mapping)
      expect(mapper(null as any)).toBe(99)
    })

    it('maps NaN to the default value, never undefined', () => {
      const mapper = createContinuousMapper(mapping)
      expect(mapper(NaN)).toBe(99)
    })

    it('maps a non-numeric string to the default value', () => {
      const mapper = createContinuousMapper(mapping)
      expect(mapper('not a number')).toBe(99)
    })

    it('still maps in-range and out-of-range numbers normally', () => {
      const mapper = createContinuousMapper(mapping)
      expect(mapper(50)).toBe(25)
      expect(mapper(0)).toBe(1)
      expect(mapper(200)).toBe(50)
    })
  })
})

// #812: a color passthrough handed the raw cell text to Cytoscape.js, which
// draws an unparseable value in its own grey (not the style default) and logs
// two warnings per element, and turns `#GG0000` into `rgb(NaN,0,0)`.
describe('createPassthroughMapper — color properties', () => {
  const mapper = createPassthroughMapper({
    type: MappingFunctionType.Passthrough,
    attribute: 'FillColor',
    visualPropertyType: VisualPropertyValueTypeName.Color,
    defaultValue: '#89D0F5',
    attributeType: ValueTypeName.String,
  })

  it.each([
    ['#FF0000', '#ff0000'],
    ['#f00', '#ff0000'],
    ['#14961e', '#14961e'],
    ['red', '#ff0000'],
    ['rgb(0, 128, 0)', '#008000'],
    ['hsl(120, 100%, 25%)', '#008000'],
    ['#ff000080', '#ff0000'],
    ['  #0000ff  ', '#0000ff'],
  ])('maps %j to %s', (cell, expected) => {
    expect(mapper(cell)).toBe(expected)
  })

  it.each([
    'ENSG00000141510',
    '',
    'FF0000',
    '#GG0000',
    'transparent',
    null,
    undefined,
    42,
  ])('falls back to the default for %j', (cell) => {
    expect(mapper(cell as never)).toBe('#89D0F5')
  })
})
