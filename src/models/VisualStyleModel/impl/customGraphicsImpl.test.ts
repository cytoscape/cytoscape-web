// @vitest-environment node
import { describe, expect, expectTypeOf, it } from 'vitest'

import { VisualProperty } from '../VisualProperty'
import { VisualPropertyValueType } from '../VisualPropertyValue'
import { ChartPropertiesType } from '../VisualPropertyValue/CustomGraphicsType'
import * as customGraphicsImpl from './customGraphicsImpl'
import {
  chartStartAngle,
  DEFAULT_CHART_START_ANGLE,
  getCustomGraphicNodeVps,
  getCustomGraphicsPropertyKeys,
  getNonCustomGraphicVps,
  getPieBackgroundColorViewModelProp,
  getPieBackgroundSizeViewModelProp,
  VALID_PIE_CHART_SLICE_INDEX_RANGE,
} from './customGraphicsImpl'
import { SpecialPropertyName } from './CyjsProperties/CyjsStyleModels/directMappingSelector'
import { createVisualStyle } from './visualStyleFnImpl'

describe('CustomGraphicsImpl', () => {
  it('exports no single-slot renderer functions', () => {
    // computeNodeCustomGraphics (customGraphicsLayers.ts) renders all nine
    // slots. The single-slot path it replaced had no caller left.
    const exported = Object.keys(customGraphicsImpl)
    for (const name of [
      'getFirstValidCustomGraphicVp',
      'getSizePropertyForCustomGraphic',
      'computeCustomGraphicsProperties',
      'computePieChartProperties',
      'computeRingChartProperties',
      'computeImageProperties',
    ]) {
      expect(exported).not.toContain(name)
    }
  })

  it('types the Desktop global-range flag as cy_globalRange', () => {
    // chartSvg.ts and useCustomGraphicState.ts read cy_globalRange.
    expectTypeOf<ChartPropertiesType>().toHaveProperty('cy_globalRange')
    expectTypeOf<ChartPropertiesType['cy_globalRange']>().toEqualTypeOf<
      boolean | undefined
    >()
  })

  describe('VALID_PIE_CHART_SLICE_INDEX_RANGE', () => {
    it('should be [1, 16]', () => {
      expect(VALID_PIE_CHART_SLICE_INDEX_RANGE).toEqual([1, 16])
    })
  })

  describe('getPieBackgroundColorViewModelProp', () => {
    it('should return correct property names for valid indices', () => {
      expect(getPieBackgroundColorViewModelProp(1)).toBe(
        SpecialPropertyName.Pie1BackgroundColor,
      )
      expect(getPieBackgroundColorViewModelProp(8)).toBe(
        SpecialPropertyName.Pie8BackgroundColor,
      )
      expect(getPieBackgroundColorViewModelProp(16)).toBe(
        SpecialPropertyName.Pie16BackgroundColor,
      )
    })

    it('should return fallback string for invalid indices', () => {
      expect(getPieBackgroundColorViewModelProp(0)).toBe('pie0BackgroundColor')
      expect(getPieBackgroundColorViewModelProp(17)).toBe(
        'pie17BackgroundColor',
      )
      expect(getPieBackgroundColorViewModelProp(-1)).toBe(
        'pie-1BackgroundColor',
      )
    })

    it('should handle all valid indices in range', () => {
      for (let i = 1; i <= 16; i++) {
        const result = getPieBackgroundColorViewModelProp(i)
        expect(result).toBeDefined()
        expect(typeof result).toBe('string')
        if (i <= 16) {
          expect(result).toContain(`pie${i}BackgroundColor`)
        }
      }
    })
  })

  describe('getPieBackgroundSizeViewModelProp', () => {
    it('should return correct property names for valid indices', () => {
      expect(getPieBackgroundSizeViewModelProp(1)).toBe(
        SpecialPropertyName.Pie1BackgroundSize,
      )
      expect(getPieBackgroundSizeViewModelProp(8)).toBe(
        SpecialPropertyName.Pie8BackgroundSize,
      )
      expect(getPieBackgroundSizeViewModelProp(16)).toBe(
        SpecialPropertyName.Pie16BackgroundSize,
      )
    })

    it('should return fallback string for invalid indices', () => {
      expect(getPieBackgroundSizeViewModelProp(0)).toBe('pie0BackgroundSize')
      expect(getPieBackgroundSizeViewModelProp(17)).toBe('pie17BackgroundSize')
      expect(getPieBackgroundSizeViewModelProp(-1)).toBe('pie-1BackgroundSize')
    })

    it('should handle all valid indices in range', () => {
      for (let i = 1; i <= 16; i++) {
        const result = getPieBackgroundSizeViewModelProp(i)
        expect(result).toBeDefined()
        expect(typeof result).toBe('string')
        if (i <= 16) {
          expect(result).toContain(`pie${i}BackgroundSize`)
        }
      }
    })
  })

  describe('getCustomGraphicsPropertyKeys', () => {
    it('should return all custom graphics property keys', () => {
      const keys = getCustomGraphicsPropertyKeys()

      expect(Array.isArray(keys)).toBe(true)
      expect(keys.length).toBeGreaterThan(0)
    })

    it('should include main pie chart properties', () => {
      const keys = getCustomGraphicsPropertyKeys()

      expect(keys).toContain(SpecialPropertyName.PieSize)
      expect(keys).toContain(SpecialPropertyName.PieStartAngle)
      expect(keys).toContain(SpecialPropertyName.PieHole)
    })

    it('should include all pie background color properties (1-16)', () => {
      const keys = getCustomGraphicsPropertyKeys()

      for (let i = 1; i <= 16; i++) {
        const colorProp = getPieBackgroundColorViewModelProp(i)
        expect(keys).toContain(colorProp)
      }
    })

    it('should include all pie background size properties (1-16)', () => {
      const keys = getCustomGraphicsPropertyKeys()

      for (let i = 1; i <= 16; i++) {
        const sizeProp = getPieBackgroundSizeViewModelProp(i)
        expect(keys).toContain(sizeProp)
      }
    })

    it('should have correct total count of properties', () => {
      const keys = getCustomGraphicsPropertyKeys()
      // 3 main properties + 16 color properties + 16 size properties
      // + 10 background layer properties + bounds expansion = 46
      expect(keys.length).toBe(46)
    })

    it('should include image properties', () => {
      const keys = getCustomGraphicsPropertyKeys()
      expect(keys).toContain(SpecialPropertyName.BackgroundImage)
      expect(keys).toContain(SpecialPropertyName.BackgroundFit)
      expect(keys).toContain(SpecialPropertyName.BackgroundImageCrossorigin)
    })

    it('should not have duplicate keys', () => {
      const keys = getCustomGraphicsPropertyKeys()
      const uniqueKeys = new Set(keys)
      expect(keys.length).toBe(uniqueKeys.size)
    })
  })

  describe('getCustomGraphicNodeVps', () => {
    it('should filter and return custom graphic visual properties', () => {
      const visualStyle = createVisualStyle()
      const allVps = Object.values(visualStyle)

      const customGraphicVps = getCustomGraphicNodeVps(allVps)

      expect(Array.isArray(customGraphicVps)).toBe(true)
      customGraphicVps.forEach((vp) => {
        expect(vp.name.startsWith('nodeImageChart')).toBe(true)
      })
    })

    it('should return sorted custom graphic properties', () => {
      const visualStyle = createVisualStyle()
      const allVps = Object.values(visualStyle)

      const customGraphicVps = getCustomGraphicNodeVps(allVps)

      if (customGraphicVps.length > 1) {
        for (let i = 0; i < customGraphicVps.length - 1; i++) {
          const nameA = customGraphicVps[i].name
          const nameB = customGraphicVps[i + 1].name
          expect(nameA.localeCompare(nameB)).toBeLessThanOrEqual(0)
        }
      }
    })

    it('should return empty array when no custom graphic properties exist', () => {
      const vps: VisualProperty<VisualPropertyValueType>[] = [
        {
          name: 'nodeShape' as any,
          group: 'node' as any,
          displayName: 'Shape',
          type: 'nodeShape' as any,
          defaultValue: 'round-rectangle',
          bypassMap: new Map(),
        },
      ]

      const result = getCustomGraphicNodeVps(vps)

      expect(result).toEqual([])
    })
  })

  describe('getNonCustomGraphicVps', () => {
    it('should filter out custom graphic visual properties', () => {
      const visualStyle = createVisualStyle()
      const allVps = Object.values(visualStyle)

      const nonCustomGraphicVps = getNonCustomGraphicVps(allVps)

      expect(Array.isArray(nonCustomGraphicVps)).toBe(true)
      nonCustomGraphicVps.forEach((vp) => {
        expect(vp.name.startsWith('nodeImageChart')).toBe(false)
      })
    })

    it('should include all non-custom-graphic properties', () => {
      const visualStyle = createVisualStyle()
      const allVps = Object.values(visualStyle)

      const nonCustomGraphicVps = getNonCustomGraphicVps(allVps)

      expect(nonCustomGraphicVps.some((vp) => vp.name === 'nodeShape')).toBe(
        true,
      )
      expect(
        nonCustomGraphicVps.some((vp) => vp.name === 'nodeBackgroundColor'),
      ).toBe(true)
    })
  })

  describe('chartStartAngle (#842)', () => {
    it('returns a numeric start angle unchanged', () => {
      expect(chartStartAngle({ cy_startAngle: 45 })).toBe(45)
      expect(chartStartAngle({ cy_startAngle: -90 })).toBe(-90)
      expect(chartStartAngle({ cy_startAngle: 0 })).toBe(0)
    })

    it('defaults a missing start angle, as Cytoscape Desktop writes none at its default', () => {
      expect(chartStartAngle({})).toBe(DEFAULT_CHART_START_ANGLE)
      expect(chartStartAngle({ cy_startAngle: undefined })).toBe(0)
    })

    it('defaults a start angle that is not a finite number', () => {
      // CX2 values are external input: a string, null or non-finite number
      // must not reach SVG path or cytoscape.js arithmetic.
      for (const bad of ['45', null, NaN, Infinity, -Infinity, {}, []]) {
        expect(chartStartAngle({ cy_startAngle: bad })).toBe(0)
      }
    })
  })
})
