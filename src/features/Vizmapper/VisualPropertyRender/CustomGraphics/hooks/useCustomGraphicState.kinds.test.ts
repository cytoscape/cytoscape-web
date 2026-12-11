import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { CustomGraphicsType } from '../../../../../models/VisualStyleModel'
import { customGraphicSvg } from '../../../../../models/VisualStyleModel/impl/customGraphics/chartSvg'
import {
  CustomGraphicsNameType,
  CustomGraphicsTypeType,
} from '../../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { DEFAULT_GRADIENT, DEFAULT_SCALE_COLORS } from '../utils/constants'
import { useCustomGraphicState } from './useCustomGraphicState'

// The kinds beyond pie, donut and image: what carries over on a kind switch,
// and what Confirm writes.

const barValue: CustomGraphicsType = {
  type: CustomGraphicsTypeType.Chart,
  name: CustomGraphicsNameType.BarChart,
  properties: {
    cy_dataColumns: ['a', 'b'],
    cy_colors: ['#FF0000', '#00FF00'],
    cy_colorScheme: 'CUSTOM',
    cy_type: 'STACKED',
    cy_range: [0, 9],
    cy_borderWidth: 2,
  },
}

const linearValue: CustomGraphicsType = {
  type: CustomGraphicsTypeType.Chart,
  name: CustomGraphicsNameType.LinearGradient,
  properties: {
    cy_angle: 45,
    cy_gradientFractions: [0, 0.5, 1],
    cy_gradientColors: ['#000000', '#FF0000', '#FFFFFF'],
  },
}

const renderState = (initialValue: CustomGraphicsType | null) =>
  renderHook(() => useCustomGraphicState({ open: true, initialValue }))

describe('useCustomGraphicState chart and gradient kinds', () => {
  it('opens each Desktop class on its own kind with every property', () => {
    const { result } = renderState(barValue)

    expect(result.current.kind).toBe(CustomGraphicsNameType.BarChart)
    expect(result.current.currentProps).toEqual(barValue.properties)
    expect(result.current.buildValue()).toEqual(barValue)
  })

  it('carries columns and colors from bar to line, not the bar-only settings', () => {
    const { result } = renderState(barValue)

    act(() => result.current.selectKind(CustomGraphicsNameType.LineChart))

    expect(result.current.currentProps).toEqual({
      cy_dataColumns: ['a', 'b'],
      cy_colors: ['#FF0000', '#00FF00'],
      cy_colorScheme: 'CUSTOM',
    })
    expect(result.current.buildValue().name).toBe(
      CustomGraphicsNameType.LineChart,
    )
  })

  it('does not hand per-column colors to a heat map color scale', () => {
    const { result } = renderState(barValue)

    act(() => result.current.selectKind(CustomGraphicsNameType.HeatMapChart))

    expect(result.current.currentProps.cy_dataColumns).toEqual(['a', 'b'])
    expect(result.current.currentProps.cy_colors).toEqual(DEFAULT_SCALE_COLORS)
    expect(result.current.currentProps.cy_colorScheme).toBe('CUSTOM')
  })

  it('starts a new heat map with the scale colors its form shows', () => {
    const { result } = renderState(null)

    act(() => result.current.selectKind(CustomGraphicsNameType.HeatMapChart))

    expect(result.current.currentProps.cy_colors).toEqual(DEFAULT_SCALE_COLORS)
    expect(result.current.currentProps.cy_colorScheme).toBe('CUSTOM')
    expect(
      (result.current.buildValue().properties as Record<string, unknown>)
        .cy_colors,
    ).toEqual(DEFAULT_SCALE_COLORS)
  })

  it('seeds the scale colors when a pie becomes a heat map', () => {
    const { result } = renderState({
      type: CustomGraphicsTypeType.Chart,
      name: CustomGraphicsNameType.PieChart,
      properties: {
        cy_dataColumns: ['a'],
        cy_colors: ['#FF0000'],
        cy_colorScheme: 'CUSTOM',
      },
    })

    act(() => result.current.selectKind(CustomGraphicsNameType.HeatMapChart))

    expect(result.current.currentProps.cy_colors).toEqual(DEFAULT_SCALE_COLORS)
  })

  // The colours form shows DEFAULT_SCALE_COLORS for any colour cy_colors
  // lacks. Whatever the dialog writes must draw those colours.
  const drawnLikeForm = (value: CustomGraphicsType) => {
    const properties: Record<string, unknown> = {
      ...(value.properties as Record<string, unknown>),
      cy_range: [-1, 1],
    }
    const draw = (colors: unknown) =>
      customGraphicSvg(
        { ...value, properties: { ...properties, cy_colors: colors } } as any,
        [[-1, 0, 1]],
        40,
        40,
      )
    expect(draw(properties.cy_colors)).toBeDefined()
    expect(draw(properties.cy_colors)).toBe(draw([...DEFAULT_SCALE_COLORS]))
  }

  it.each([
    ['empty', { cy_colors: [] }],
    ['absent', {}],
  ])(
    'draws the form colors when heat strips with %s colors become a heat map',
    (_label, colors) => {
      const { result } = renderState({
        type: CustomGraphicsTypeType.Chart,
        name: CustomGraphicsNameType.BarChart,
        properties: {
          cy_dataColumns: ['a', 'b'],
          cy_type: 'HEAT_STRIPS',
          ...colors,
        },
      })

      act(() => result.current.selectKind(CustomGraphicsNameType.HeatMapChart))

      drawnLikeForm(result.current.buildValue())
    },
  )

  it.each([
    ['empty', { cy_colors: [] }],
    ['absent', {}],
  ])(
    'draws the form colors for a heat map with %s colors after a gradient',
    (_label, colors) => {
      const { result } = renderState({
        type: CustomGraphicsTypeType.Chart,
        name: CustomGraphicsNameType.HeatMapChart,
        properties: { cy_dataColumns: ['a'], ...colors },
      })
      drawnLikeForm(result.current.buildValue())

      act(() =>
        result.current.selectKind(CustomGraphicsNameType.LinearGradient),
      )
      act(() => result.current.selectKind(CustomGraphicsNameType.HeatMapChart))

      drawnLikeForm(result.current.buildValue())
    },
  )

  it('keeps a heat map with its own colors when it opens', () => {
    const colors = ['#000000', '#111111', '#222222']
    const { result } = renderState({
      type: CustomGraphicsTypeType.Chart,
      name: CustomGraphicsNameType.HeatMapChart,
      properties: { cy_dataColumns: ['a'], cy_colors: colors },
    })

    expect(result.current.currentProps.cy_colors).toEqual(colors)
  })

  it('carries the color stops from a linear to a radial gradient', () => {
    const { result } = renderState(linearValue)

    act(() => result.current.selectKind(CustomGraphicsNameType.RadialGradient))

    expect(result.current.currentProps).toEqual({
      cy_center: { x: 0.5, y: 0.5 },
      cy_radius: 1,
      cy_gradientFractions: [0, 0.5, 1],
      cy_gradientColors: ['#000000', '#FF0000', '#FFFFFF'],
    })
  })

  it('carries nothing between a chart, a gradient and an image', () => {
    const { result } = renderState(barValue)

    act(() => result.current.selectKind(CustomGraphicsNameType.LinearGradient))
    expect(result.current.currentProps).toEqual({
      cy_angle: 0,
      cy_gradientFractions: [...DEFAULT_GRADIENT.cy_gradientFractions],
      cy_gradientColors: [...DEFAULT_GRADIENT.cy_gradientColors],
    })
    expect(result.current.isComplete).toBe(true)

    act(() => result.current.selectKind(CustomGraphicsNameType.Image))
    expect(result.current.currentProps).toEqual({ url: '' })
    expect(result.current.isComplete).toBe(false)

    // Going back finds the bar chart as it was left
    act(() => result.current.selectKind(CustomGraphicsNameType.BarChart))
    expect(result.current.currentProps).toEqual(barValue.properties)
  })

  it('updateProperties merges a patch and removes an undefined key', () => {
    const { result } = renderState(barValue)

    act(() =>
      result.current.updateProperties({
        cy_orientation: 'HORIZONTAL',
        cy_borderWidth: undefined,
      }),
    )

    expect(result.current.currentProps.cy_orientation).toBe('HORIZONTAL')
    expect('cy_borderWidth' in result.current.currentProps).toBe(false)
    expect(result.current.currentProps.cy_type).toBe('STACKED')
  })

  it('previews sample values when no node row has the columns', () => {
    const { result } = renderState(barValue)

    expect(result.current.previewSeries).toHaveLength(1)
    expect(result.current.previewSeries[0].every(Number.isFinite)).toBe(true)
  })
})
