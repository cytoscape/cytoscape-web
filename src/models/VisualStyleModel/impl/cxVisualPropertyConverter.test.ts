// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { ValueTypeName } from '../../TableModel'
import { ContinuousMappingFunction } from '../VisualMappingFunction/ContinuousMappingFunction'
import { DiscreteMappingFunction } from '../VisualMappingFunction/DiscreteMappingFunction'
import { MappingFunctionType } from '../VisualMappingFunction/MappingFunctionType'
import { PassthroughMappingFunction } from '../VisualMappingFunction/PassthroughMappingFunction'
import { CustomGraphicsType, EdgeArrowShapeType } from '../VisualPropertyValue'
import { VisualPropertyValueTypeName } from '../VisualPropertyValueTypeName'
import {
  convertContinuousMappingToCX,
  convertDiscreteMappingToCX,
  convertPassthroughMappingToCX,
  cxVisualPropertyConverter,
  VPBooleanConverter,
  VPColorConverter,
  VPCustomGraphicsConverter,
  VPCustomGraphicsPositionConverter,
  VPCustomGraphicsSizeConverter,
  VPEdgeArrowShapeTypeConverter,
  VPFontTypeConverter,
  VPNodeLabelPositionConverter,
  VPNumberConverter,
  VPStringConverter,
  vpToCX,
} from './cxVisualPropertyConverter'
import { createVisualStyle } from './visualStyleFnImpl'

const NONE_GRAPHIC: CustomGraphicsType = {
  type: 'none',
  name: 'none',
  properties: {},
}

// Desktop's null graphic, as the CX2 export writes a None value.
const NULL_GRAPHIC_CX = {
  type: 'image',
  name: 'org.cytoscape.cg.model.NullCustomGraphics',
  properties: { id: 0, url: '[ Remove Graphics ]', tag: '' },
}

const PIE_GRAPHIC: CustomGraphicsType = {
  type: 'chart',
  name: 'org.cytoscape.PieChart',
  properties: {
    cy_range: [0, 1],
    cy_colors: ['#ff0000', '#00ff00'],
    cy_dataColumns: ['a', 'b'],
  },
} as unknown as CustomGraphicsType

// to run these: npx jest src/models/VisualStyleModel/impl/cxVisualPropertyConverter.test.ts

describe('cxVisualPropertyConverter', () => {
  describe('vpToCX', () => {
    it('should convert font values to CX font format', () => {
      const result = vpToCX('nodeLabelFont', 'sans-serif')

      expect(result).toHaveProperty('FONT_FAMILY')
      expect(result).toHaveProperty('FONT_STYLE')
      expect(result).toHaveProperty('FONT_WEIGHT')
      expect((result as any).FONT_FAMILY).toBe('sans-serif')
    })

    it('writes a missing custom graphics value unchanged', () => {
      expect(vpToCX('nodeImageChart1', undefined as any)).toBeUndefined()
      expect(vpToCX('nodeImageChart9', null as any)).toBeNull()
    })

    it('should pass through non-font values', () => {
      const result = vpToCX('nodeBackgroundColor', '#FF0000')

      expect(result).toBe('#FF0000')
    })

    it('should handle string values', () => {
      const result = vpToCX('nodeLabel', 'test label')

      expect(result).toBe('test label')
    })

    it('should handle number values', () => {
      const result = vpToCX('nodeWidth', 100)

      expect(result).toBe(100)
    })

    it('should export custom-graphic sizes as floating-point strings for Desktop', () => {
      // Desktop's CX2 importer casts NODE_CUSTOMGRAPHICS_SIZE to Double; a JSON integer
      // (50) throws ClassCastException, so we emit "50.0".
      expect(vpToCX('nodeImageChartSize1', 50)).toBe('50.0')
    })

    it('should label raster image custom graphics as the bitmap class', () => {
      const cg = {
        type: 'image',
        name: 'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
        properties: { url: 'https://example.com/pic.png' },
      }
      const result = vpToCX('nodeImageChart1', cg as any) as any
      expect(result.name).toBe(
        'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
      )
      expect(result.properties.tag).toBe('bitmap image')
      expect(typeof result.properties.id).toBe('number')
    })

    it('should label SVG image custom graphics as the SVG class', () => {
      // Even when the stored name is the bitmap class, SVG URL content must be
      // re-labeled to the SVG factory or Desktop draws a "?" placeholder.
      const cg = {
        type: 'image',
        name: 'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
        properties: { url: 'data:image/svg+xml,%3Csvg%3E%3C/svg%3E' },
      }
      const result = vpToCX('nodeImageChart1', cg as any) as any
      expect(result.name).toBe(
        'org.cytoscape.ding.customgraphics.image.SVGCustomGraphics',
      )
      expect(result.properties.tag).toBe('vector image')
    })

    it('exports an image custom graphic of an unknown class unchanged', () => {
      const cg = {
        type: 'image',
        name: 'org.example.CustomImage',
        properties: { data: 'abc' },
      }
      expect(vpToCX('nodeImageChart1', cg as any)).toEqual(cg)
    })

    it('does not throw on a known image class with a non-string url', () => {
      const cg = {
        type: 'image',
        name: 'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
        properties: { url: 42 },
      }
      const result = vpToCX('nodeImageChart1', cg as any) as any
      expect(result.name).toBe(
        'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
      )
      expect(result.properties.tag).toBe('bitmap image')
    })
  })

  describe('convertPassthroughMappingToCX', () => {
    it('should convert passthrough mapping to CX format', () => {
      const vs = createVisualStyle()
      const vp = vs.nodeLabel
      const mapping: PassthroughMappingFunction = {
        type: MappingFunctionType.Passthrough,
        attribute: 'name',
        visualPropertyType: VisualPropertyValueTypeName.String,
        defaultValue: '',
        attributeType: ValueTypeName.String,
      }

      const result = convertPassthroughMappingToCX(vs, vp, mapping, true)

      expect(result.type).toBe('PASSTHROUGH')
      expect(result.definition.attribute).toBe('name')
    })

    it('should include type when attribute not in table', () => {
      const vs = createVisualStyle()
      const vp = vs.nodeLabel
      const mapping: PassthroughMappingFunction = {
        type: MappingFunctionType.Passthrough,
        attribute: 'name',
        visualPropertyType: VisualPropertyValueTypeName.String,
        defaultValue: '',
        attributeType: ValueTypeName.String,
      }

      const result = convertPassthroughMappingToCX(vs, vp, mapping, false)

      expect(result.definition.type).toBe(ValueTypeName.String)
    })
  })

  describe('convertDiscreteMappingToCX', () => {
    it('should convert discrete mapping to CX format', () => {
      const vs = createVisualStyle()
      const vp = vs.nodeBackgroundColor
      const vpValueMap = new Map([
        ['type1', '#FF0000'],
        ['type2', '#00FF00'],
      ])
      const mapping: DiscreteMappingFunction = {
        type: MappingFunctionType.Discrete,
        attribute: 'type',
        vpValueMap,
        visualPropertyType: VisualPropertyValueTypeName.Color,
        defaultValue: '#CCCCCC',
        attributeType: ValueTypeName.String,
      }

      const result = convertDiscreteMappingToCX(vs, vp, mapping, true)

      expect(result.type).toBe('DISCRETE')
      expect(result.definition.attribute).toBe('type')
      expect(result.definition.map).toHaveLength(2)
      expect(result.definition.map[0].v).toBe('type1')
    })

    it('should include type when attribute not in table', () => {
      const vs = createVisualStyle()
      const vp = vs.nodeBackgroundColor
      const vpValueMap = new Map([['type1', '#FF0000']])
      const mapping: DiscreteMappingFunction = {
        type: MappingFunctionType.Discrete,
        attribute: 'type',
        vpValueMap,
        visualPropertyType: VisualPropertyValueTypeName.Color,
        defaultValue: '#CCCCCC',
        attributeType: ValueTypeName.String,
      }

      const result = convertDiscreteMappingToCX(vs, vp, mapping, false)

      expect(result.definition.type).toBe(ValueTypeName.String)
    })

    it('writes None entries of a custom graphics discrete mapping as NullCustomGraphics', () => {
      const vs = createVisualStyle()
      const vp = vs.nodeImageChart1
      const mapping: DiscreteMappingFunction = {
        type: MappingFunctionType.Discrete,
        attribute: 'type',
        vpValueMap: new Map<string, CustomGraphicsType>([
          ['a', NONE_GRAPHIC],
          ['b', PIE_GRAPHIC],
          ['c', { ...NONE_GRAPHIC }],
        ]),
        visualPropertyType: VisualPropertyValueTypeName.CustomGraphic,
        defaultValue: NONE_GRAPHIC,
        attributeType: ValueTypeName.String,
      }

      const result = convertDiscreteMappingToCX(vs, vp, mapping, true)

      expect(result.definition.map).toEqual([
        { v: 'a', vp: NULL_GRAPHIC_CX },
        { v: 'b', vp: PIE_GRAPHIC },
        { v: 'c', vp: NULL_GRAPHIC_CX },
      ])
      expect(JSON.stringify(result)).not.toContain('"none"')

      // Round trip: each entry reads back as the value it was written from.
      const { valueConverter } = VPCustomGraphicsConverter(
        'NODE_CUSTOMGRAPHICS_1',
      )
      expect(
        result.definition.map.map((entry) => valueConverter(entry.vp)),
      ).toEqual([NONE_GRAPHIC, PIE_GRAPHIC, NONE_GRAPHIC])
    })

    it('keeps a "none" string value on a property that is not a custom graphic', () => {
      const vs = createVisualStyle()
      const vp = vs.edgeTargetArrowShape
      const mapping: DiscreteMappingFunction = {
        type: MappingFunctionType.Discrete,
        attribute: 'type',
        vpValueMap: new Map([['a', EdgeArrowShapeType.None]]),
        visualPropertyType: VisualPropertyValueTypeName.EdgeArrowShape,
        defaultValue: EdgeArrowShapeType.None,
        attributeType: ValueTypeName.String,
      }

      const result = convertDiscreteMappingToCX(vs, vp, mapping, true)

      expect(result.definition.map).toEqual([
        { v: 'a', vp: EdgeArrowShapeType.None },
      ])
    })
  })

  describe('convertContinuousMappingToCX', () => {
    it('writes None regions of a custom graphics continuous mapping as NullCustomGraphics', () => {
      const vs = createVisualStyle()
      const vp = vs.nodeImageChart1
      const mapping: ContinuousMappingFunction = {
        type: MappingFunctionType.Continuous,
        attribute: 'score',
        visualPropertyType: VisualPropertyValueTypeName.CustomGraphic,
        defaultValue: NONE_GRAPHIC,
        attributeType: ValueTypeName.Double,
        min: { value: 0, vpValue: NONE_GRAPHIC, inclusive: true },
        max: { value: 100, vpValue: PIE_GRAPHIC, inclusive: true },
        controlPoints: [
          { value: 0, vpValue: NONE_GRAPHIC },
          { value: 100, vpValue: PIE_GRAPHIC },
        ],
        ltMinVpValue: NONE_GRAPHIC,
        gtMaxVpValue: PIE_GRAPHIC,
      }

      const result = convertContinuousMappingToCX(vs, vp, mapping, true)

      expect(result.definition.map).toEqual([
        {
          max: 0,
          maxVPValue: NULL_GRAPHIC_CX,
          includeMax: true,
          includeMin: false,
        },
        {
          min: 0,
          max: 100,
          minVPValue: NULL_GRAPHIC_CX,
          maxVPValue: PIE_GRAPHIC,
          includeMin: true,
          includeMax: true,
        },
        {
          min: 100,
          minVPValue: PIE_GRAPHIC,
          includeMin: true,
          includeMax: false,
        },
      ])

      // Round trip: import reads the None region back as None.
      const { valueConverter } = VPCustomGraphicsConverter(
        'NODE_CUSTOMGRAPHICS_1',
      )
      const written = result.definition.map[0].maxVPValue as CustomGraphicsType
      expect(valueConverter(written)).toEqual(NONE_GRAPHIC)
    })

    it('should convert continuous mapping to CX format', () => {
      const vs = createVisualStyle()
      const vp = vs.nodeWidth
      const mapping: ContinuousMappingFunction = {
        type: MappingFunctionType.Continuous,
        attribute: 'score',
        visualPropertyType: VisualPropertyValueTypeName.Number,
        defaultValue: 50,
        attributeType: ValueTypeName.Double,
        min: {
          value: 0,
          vpValue: 10,
          inclusive: true,
        },
        max: {
          value: 100,
          vpValue: 100,
          inclusive: true,
        },
        controlPoints: [{ value: 50, vpValue: 50 }],
        ltMinVpValue: 10,
        gtMaxVpValue: 100,
      }

      const result = convertContinuousMappingToCX(vs, vp, mapping, true)

      expect(result.type).toBe('CONTINUOUS')
      expect(result.definition.attribute).toBe('score')
      expect(result.definition.map.length).toBeGreaterThan(0)
    })

    it('should include type when attribute not in table', () => {
      const vs = createVisualStyle()
      const vp = vs.nodeWidth
      const mapping: ContinuousMappingFunction = {
        type: MappingFunctionType.Continuous,
        attribute: 'score',
        visualPropertyType: VisualPropertyValueTypeName.Number,
        defaultValue: 50,
        attributeType: ValueTypeName.Double,
        min: {
          value: 0,
          vpValue: 10,
          inclusive: true,
        },
        max: {
          value: 100,
          vpValue: 100,
          inclusive: true,
        },
        controlPoints: [{ value: 50, vpValue: 50 }],
        ltMinVpValue: 10,
        gtMaxVpValue: 100,
      }

      const result = convertContinuousMappingToCX(vs, vp, mapping, false)

      expect(result.definition.type).toBe(ValueTypeName.Double)
    })
  })

  describe('VPColorConverter', () => {
    it('should create a color converter', () => {
      const converter = VPColorConverter('NODE_BACKGROUND_COLOR')

      expect(converter.cxVPName).toBe('NODE_BACKGROUND_COLOR')
      expect(converter.valueConverter('#FF0000')).toBe('#FF0000')
    })
  })

  describe('VPStringConverter', () => {
    it('should create a string converter', () => {
      const converter = VPStringConverter('NODE_LABEL')

      expect(converter.cxVPName).toBe('NODE_LABEL')
      expect(converter.valueConverter('test')).toBe('test')
    })
  })

  describe('VPNumberConverter', () => {
    it('should create a number converter', () => {
      const converter = VPNumberConverter('NODE_WIDTH')

      expect(converter.cxVPName).toBe('NODE_WIDTH')
      expect(converter.valueConverter(100)).toBe(100)
    })
  })

  describe('VPFontTypeConverter', () => {
    it('should create a font converter', () => {
      const converter = VPFontTypeConverter('NODE_LABEL_FONT_FACE')

      expect(converter.cxVPName).toBe('NODE_LABEL_FONT_FACE')
      const result = converter.valueConverter({
        FONT_FAMILY: 'sans-serif',
        FONT_STYLE: 'normal',
        FONT_WEIGHT: 'normal',
      } as any)
      expect(result).toBe('sans-serif')
    })
  })

  describe('VPEdgeArrowShapeTypeConverter', () => {
    it('should convert Arrow to Triangle', () => {
      const converter = VPEdgeArrowShapeTypeConverter('EDGE_TARGET_ARROW_SHAPE')

      expect(converter.cxVPName).toBe('EDGE_TARGET_ARROW_SHAPE')
      expect(converter.valueConverter(EdgeArrowShapeType.Arrow)).toBe(
        EdgeArrowShapeType.Triangle,
      )
    })

    it('should pass through other arrow shapes', () => {
      const converter = VPEdgeArrowShapeTypeConverter('EDGE_TARGET_ARROW_SHAPE')

      expect(converter.valueConverter(EdgeArrowShapeType.Circle)).toBe(
        EdgeArrowShapeType.Circle,
      )
      expect(converter.valueConverter(EdgeArrowShapeType.Diamond)).toBe(
        EdgeArrowShapeType.Diamond,
      )
    })
  })

  describe('VPBooleanConverter', () => {
    it('should create a boolean converter', () => {
      const converter = VPBooleanConverter('PROPERTY')

      expect(converter.cxVPName).toBe('PROPERTY')
      expect(converter.valueConverter(true)).toBe(true)
      expect(converter.valueConverter(false)).toBe(false)
    })
  })

  describe('VPNodeLabelPositionConverter', () => {
    it('should create a label position converter', () => {
      const converter = VPNodeLabelPositionConverter('NODE_LABEL_POSITION')

      expect(converter.cxVPName).toBe('NODE_LABEL_POSITION')
      const position = {
        HORIZONTAL_ALIGN: 'center',
        VERTICAL_ALIGN: 'center',
        HORIZONTAL_ANCHOR: 'center',
        VERTICAL_ANCHOR: 'center',
        JUSTIFICATION: 'center',
        MARGIN_X: 0,
        MARGIN_Y: 0,
      }
      expect(converter.valueConverter(position as any)).toEqual(position)
    })
  })

  describe('VPCustomGraphicsConverter', () => {
    it('should create a custom graphics converter', () => {
      const converter = VPCustomGraphicsConverter('NODE_CUSTOMGRAPHICS_1')

      expect(converter.cxVPName).toBe('NODE_CUSTOMGRAPHICS_1')
      const customGraphics = {
        type: 'chart',
        name: 'org.cytoscape.PieChart',
        properties: {},
      }
      expect(converter.valueConverter(customGraphics as any)).toEqual(
        customGraphics,
      )
    })

    it('should return default when value is undefined', () => {
      const converter = VPCustomGraphicsConverter('NODE_CUSTOMGRAPHICS_1')

      // valueConverter accepts optional parameter, but we need to cast it
      const result = converter.valueConverter(undefined as any)
      expect(result.type).toBe('none')
      expect(result.name).toBe('none')
    })

    it.each([
      ['the exported null graphic', NULL_GRAPHIC_CX],
      [
        'the null graphic with other properties',
        { type: 'chart', name: 'org.cytoscape.cg.model.NullCustomGraphics' },
      ],
      [
        'the older null graphic class',
        {
          type: 'image',
          name: 'org.cytoscape.ding.customgraphics.NullCustomGraphics',
          properties: { id: 3 },
        },
      ],
      [
        'the CX1 string',
        'org.cytoscape.cg.model.NullCustomGraphics,0,[ Remove Graphics ],',
      ],
      [
        'the older CX1 string',
        'org.cytoscape.ding.customgraphics.NullCustomGraphics,0,[ Remove Graphics ],',
      ],
      ['a none value', { type: 'none', name: 'none', properties: {} }],
      ['a none type with a stray name', { type: 'none', name: 'x' }],
    ])('reads %s as None', (_label, written) => {
      const converter = VPCustomGraphicsConverter('NODE_CUSTOMGRAPHICS_1')
      expect(converter.valueConverter(written as any)).toEqual(NONE_GRAPHIC)
    })

    it('keeps an unknown class whose name only contains NullCustomGraphics', () => {
      const converter = VPCustomGraphicsConverter('NODE_CUSTOMGRAPHICS_1')
      const value = {
        type: 'image',
        name: 'org.example.NullCustomGraphicsPlus',
        properties: { a: 1 },
      }
      expect(converter.valueConverter(value as any)).toEqual(value)
    })

    it('writes a None value as the null graphic and nothing else as it', () => {
      expect(vpToCX('nodeImageChart1', NONE_GRAPHIC)).toEqual(NULL_GRAPHIC_CX)
      expect(vpToCX('nodeImageChart9', { ...NONE_GRAPHIC })).toEqual(
        NULL_GRAPHIC_CX,
      )
      expect(vpToCX('nodeImageChart1', PIE_GRAPHIC)).toEqual(PIE_GRAPHIC)
    })

    it.each([
      ['missing', undefined],
      ['null', null],
      ['a string', 'x'],
      ['an array', [1]],
    ])('coerces %s properties to {}', (_label, properties) => {
      const converter = VPCustomGraphicsConverter('NODE_CUSTOMGRAPHICS_1')
      const value: Record<string, unknown> = {
        type: 'chart',
        name: 'org.cytoscape.BarChart',
      }
      if (properties !== undefined) value.properties = properties
      expect(converter.valueConverter(value as any)).toEqual({
        type: 'chart',
        name: 'org.cytoscape.BarChart',
        properties: {},
      })
    })
  })

  describe('VPCustomGraphicsPositionConverter', () => {
    it('should create a custom graphics position converter', () => {
      const converter = VPCustomGraphicsPositionConverter(
        'NODE_CUSTOMGRAPHICS_POSITION_1',
      )

      expect(converter.cxVPName).toBe('NODE_CUSTOMGRAPHICS_POSITION_1')
      const position = {
        justification: 'center',
        marginX: 0,
        marginY: 0,
        entityAnchor: 'C',
        graphicsAnchor: 'C',
      }
      expect(converter.valueConverter(position as any)).toEqual(position)
    })
  })

  describe('VPCustomGraphicsSizeConverter', () => {
    it('should create a custom graphics size converter', () => {
      const converter = VPCustomGraphicsSizeConverter(
        'NODE_CUSTOMGRAPHICS_SIZE_1',
      )

      expect(converter.cxVPName).toBe('NODE_CUSTOMGRAPHICS_SIZE_1')
      expect(converter.valueConverter(100)).toBe(100)
    })

    it('should return default size when value is undefined', () => {
      const converter = VPCustomGraphicsSizeConverter(
        'NODE_CUSTOMGRAPHICS_SIZE_1',
      )

      // valueConverter accepts optional parameter, but we need to cast it
      expect(converter.valueConverter(undefined as any)).toBe(50)
    })
  })

  describe('cxVisualPropertyConverter', () => {
    it('should contain converters for all visual properties', () => {
      expect(cxVisualPropertyConverter.nodeShape).toBeDefined()
      expect(cxVisualPropertyConverter.nodeBackgroundColor).toBeDefined()
      expect(cxVisualPropertyConverter.edgeLineColor).toBeDefined()
      expect(cxVisualPropertyConverter.networkBackgroundColor).toBeDefined()
    })

    it('should have correct CX names for node properties', () => {
      expect(cxVisualPropertyConverter.nodeShape.cxVPName).toBe('NODE_SHAPE')
      expect(cxVisualPropertyConverter.nodeBackgroundColor.cxVPName).toBe(
        'NODE_BACKGROUND_COLOR',
      )
      expect(cxVisualPropertyConverter.nodeWidth.cxVPName).toBe('NODE_WIDTH')
      expect(cxVisualPropertyConverter.nodeHeight.cxVPName).toBe('NODE_HEIGHT')
    })

    it('should have correct CX names for edge properties', () => {
      expect(cxVisualPropertyConverter.edgeLineColor.cxVPName).toBe(
        'EDGE_LINE_COLOR',
      )
      expect(cxVisualPropertyConverter.edgeWidth.cxVPName).toBe('EDGE_WIDTH')
      expect(cxVisualPropertyConverter.edgeTargetArrowShape.cxVPName).toBe(
        'EDGE_TARGET_ARROW_SHAPE',
      )
    })

    it('should have correct CX names for custom graphics', () => {
      expect(cxVisualPropertyConverter.nodeImageChart1.cxVPName).toBe(
        'NODE_CUSTOMGRAPHICS_1',
      )
      expect(cxVisualPropertyConverter.nodeImageChartSize1.cxVPName).toBe(
        'NODE_CUSTOMGRAPHICS_SIZE_1',
      )
    })
  })
})
