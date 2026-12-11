import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { CustomGraphicsType } from '../../../../../models/VisualStyleModel'
import {
  CustomGraphicsNameType,
  CustomGraphicsTypeType,
} from '../../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { useCustomGraphicState } from './useCustomGraphicState'

// Classes the dialog does not author, and charts with inline cy_values.

const appValue = {
  type: CustomGraphicsTypeType.Chart,
  name: 'org.example.AppChart',
  properties: { anything: 1 },
} as unknown as CustomGraphicsType

const nullValue = {
  type: CustomGraphicsTypeType.Chart,
  name: 'org.cytoscape.cg.model.NullCustomGraphics',
  properties: {},
} as unknown as CustomGraphicsType

const inlinePie: CustomGraphicsType = {
  type: CustomGraphicsTypeType.Chart,
  name: CustomGraphicsNameType.PieChart,
  properties: { cy_values: [1, 2, 3], cy_colors: ['#ff0000'] } as any,
}

const renderState = (initialValue: CustomGraphicsType | null) =>
  renderHook(() => useCustomGraphicState({ open: true, initialValue }))

describe('useCustomGraphicState unknown classes', () => {
  it.each([
    ['an app class', appValue],
    ['NullCustomGraphics', nullValue],
  ])('reports %s and stays incomplete until a kind is picked', (_, value) => {
    const { result } = renderState(value)

    expect(result.current.unknownClass).toBe(value.name)
    expect(result.current.kindPicked).toBe(false)
    expect(result.current.isComplete).toBe(false)
  })

  it('counts picking the highlighted default kind as a pick', () => {
    const { result } = renderState(appValue)

    act(() => result.current.selectKind(CustomGraphicsNameType.PieChart))
    expect(result.current.kindPicked).toBe(true)

    act(() => result.current.selectKind(CustomGraphicsNameType.LinearGradient))
    expect(result.current.isComplete).toBe(true)
    expect(result.current.buildValue().name).toBe(
      CustomGraphicsNameType.LinearGradient,
    )
  })

  it('reports no unknown class for a known kind or for none', () => {
    expect(renderState(inlinePie).result.current.unknownClass).toBeUndefined()
    expect(renderState(null).result.current.unknownClass).toBeUndefined()
  })
})

describe('useCustomGraphicState inline cy_values', () => {
  it('treats a chart with cy_values and no cy_dataColumns as complete', () => {
    const { result } = renderState(inlinePie)

    expect(result.current.isComplete).toBe(true)
    expect(result.current.buildValue().properties).toMatchObject({
      cy_values: [1, 2, 3],
    })
  })
})
