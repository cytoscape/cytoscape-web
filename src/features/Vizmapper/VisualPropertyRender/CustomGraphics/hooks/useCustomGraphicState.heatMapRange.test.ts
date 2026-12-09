import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { useTableStore } from '../../../../../data/hooks/stores/TableStore'
import { useWorkspaceStore } from '../../../../../data/hooks/stores/WorkspaceStore'
import { CustomGraphicsType } from '../../../../../models/VisualStyleModel'
import {
  CustomGraphicsNameType,
  CustomGraphicsTypeType,
} from '../../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { previewSvgUrl } from '../utils/kinds'
import { useCustomGraphicState } from './useCustomGraphicState'

// A heat map draws light grey blocks without `cy_range`. The dialog has no
// range control, so it fills the range from the node table.

const NETWORK_ID = 'net1'
const LIGHT_GRAY = 'c0c0c0'

const heatMap = (properties: Record<string, unknown>): CustomGraphicsType => ({
  type: CustomGraphicsTypeType.Chart,
  name: CustomGraphicsNameType.HeatMapChart,
  properties: {
    cy_dataColumns: ['a', 'b'],
    cy_colors: [],
    cy_colorScheme: '',
    ...properties,
  },
})

const renderState = (initialValue: CustomGraphicsType | null) =>
  renderHook(() => useCustomGraphicState({ open: true, initialValue }))

const propertiesOf = (value: CustomGraphicsType) =>
  value.properties as Record<string, unknown>

const svgOf = (value: CustomGraphicsType, series: number[][]): string =>
  decodeURIComponent(
    previewSvgUrl(value.name, propertiesOf(value), 40, series) ?? '',
  ).toLowerCase()

describe('useCustomGraphicState heat map range', () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      workspace: { currentNetworkId: NETWORK_ID } as any,
    })
    useTableStore.setState({
      tables: {
        [NETWORK_ID]: {
          nodeTable: {
            id: NETWORK_ID,
            columns: [
              { name: 'a', type: 'double' },
              { name: 'b', type: 'double' },
              { name: 'c', type: 'double' },
            ],
            rows: new Map([
              ['1', { a: -2, b: 3, c: 40 }],
              ['2', { a: 1, b: 7, c: -50 }],
            ]),
          },
          edgeTable: { id: NETWORK_ID, columns: [], rows: new Map() },
        },
      } as any,
    })
  })

  it('gives a new heat map the range of its columns over all nodes', () => {
    const { result } = renderState(null)

    act(() => result.current.selectKind(CustomGraphicsNameType.HeatMapChart))
    act(() =>
      result.current.handleAttributesAndColorsUpdate(['a', 'b'], [], ''),
    )

    const value = result.current.buildValue()
    expect(propertiesOf(value).cy_range).toEqual([-2, 7])
    expect(propertiesOf(value).cy_autoRange).toBe(true)
    expect(svgOf(value, result.current.previewSeries)).not.toContain(LIGHT_GRAY)
  })

  it('follows the columns while the range is automatic', () => {
    const { result } = renderState(null)

    act(() => result.current.selectKind(CustomGraphicsNameType.HeatMapChart))
    act(() =>
      result.current.handleAttributesAndColorsUpdate(['a', 'b'], [], ''),
    )
    act(() =>
      result.current.handleAttributesAndColorsUpdate(['a', 'b', 'c'], [], ''),
    )

    expect(propertiesOf(result.current.buildValue()).cy_range).toEqual([
      -50, 40,
    ])
  })

  it('recomputes a Desktop range marked automatic', () => {
    const { result } = renderState(
      heatMap({ cy_range: [0, 100], cy_autoRange: true }),
    )

    expect(propertiesOf(result.current.buildValue()).cy_range).toEqual([-2, 7])
  })

  it('keeps a range that is not marked automatic', () => {
    const value = heatMap({ cy_range: [0, 100] })
    const { result } = renderState(value)

    expect(result.current.buildValue()).toEqual(value)
  })

  it('leaves an existing heat map without colours colourless', () => {
    const value: CustomGraphicsType = {
      type: CustomGraphicsTypeType.Chart,
      name: CustomGraphicsNameType.HeatMapChart,
      properties: { cy_dataColumns: ['a', 'b'], cy_range: [0, 100] } as any,
    }
    const { result } = renderState(value)

    const properties = propertiesOf(result.current.buildValue())
    expect(properties).not.toHaveProperty('cy_colors')
    expect(properties).not.toHaveProperty('cy_colorScheme')
    expect(result.current.buildValue()).toEqual(value)
  })

  it('gives a new heat map the scale colours', () => {
    const { result } = renderState(null)

    act(() => result.current.selectKind(CustomGraphicsNameType.HeatMapChart))

    const properties = propertiesOf(result.current.buildValue())
    expect(properties.cy_colors).toHaveLength(3)
    expect(properties.cy_colorScheme).toBe('CUSTOM')
  })

  it('leaves a per-node range alone', () => {
    const value = heatMap({ cy_globalRange: false })
    const { result } = renderState(value)

    expect(result.current.buildValue()).toEqual(value)
  })
})
