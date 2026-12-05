import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { useTableStore } from '../../../../../data/hooks/stores/TableStore'
import { useWorkspaceStore } from '../../../../../data/hooks/stores/WorkspaceStore'
import { CustomGraphicsType } from '../../../../../models/VisualStyleModel'
import { customGraphicSvg } from '../../../../../models/VisualStyleModel/impl/customGraphics/chartSvg'
import { CustomGraphicsNameType } from '../../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { CustomGraphicKind } from '../utils/kinds'
import { useCustomGraphicState } from './useCustomGraphicState'

// Without `cy_range`, Bar, Line and Box charts scale each node to its own
// values. The dialog has no range control, so it fills a range shared by all
// nodes from the node table, as it does for heat maps.

const NETWORK_ID = 'net1'

const renderState = () =>
  renderHook(() => useCustomGraphicState({ open: true, initialValue: null }))

const authored = (kind: CustomGraphicKind): CustomGraphicsType => {
  const { result } = renderState()
  act(() => result.current.selectKind(kind))
  act(() => result.current.handleAttributesAndColorsUpdate(['a', 'b'], [], ''))
  return result.current.buildValue()
}

const propertiesOf = (value: CustomGraphicsType) =>
  value.properties as Record<string, unknown>

const svgOf = (value: CustomGraphicsType, series: number[][]) =>
  customGraphicSvg(
    { type: value.type, name: value.name, properties: propertiesOf(value) },
    series,
    40,
    40,
  )

describe('useCustomGraphicState chart range', () => {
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
            ],
            rows: new Map([
              ['1', { a: 1, b: 2 }],
              ['2', { a: 10, b: 20 }],
            ]),
          },
          edgeTable: { id: NETWORK_ID, columns: [], rows: new Map() },
        },
      } as any,
    })
  })

  it('draws different bars for nodes (1, 2) and (10, 20)', () => {
    const value = authored(CustomGraphicsNameType.BarChart)

    expect(svgOf(value, [[1], [2]])).not.toEqual(svgOf(value, [[10], [20]]))
  })

  it('gives a new bar chart the range of its columns over all nodes, from 0', () => {
    const value = authored(CustomGraphicsNameType.BarChart)

    expect(propertiesOf(value).cy_range).toEqual([0, 20])
    expect(propertiesOf(value).cy_autoRange).toBe(true)
  })

  it('gives a new line chart the range of its columns over all nodes, from 0', () => {
    const value = authored(CustomGraphicsNameType.LineChart)

    expect(propertiesOf(value).cy_range).toEqual([0, 20])
    expect(svgOf(value, [[1, 2]])).toBeDefined()
    expect(svgOf(value, [[1, 2]])).not.toEqual(svgOf(value, [[10, 20]]))
  })

  it('gives a new box chart the range of its columns over all nodes', () => {
    const value = authored(CustomGraphicsNameType.BoxChart)

    expect(propertiesOf(value).cy_range).toEqual([1, 20])
    expect(propertiesOf(value).cy_autoRange).toBe(true)
  })

  it('ranges a stacked bar chart over the stacked sums', () => {
    useTableStore.setState({
      tables: {
        [NETWORK_ID]: {
          nodeTable: {
            id: NETWORK_ID,
            columns: [{ name: 'l', type: 'list_of_double' }],
            rows: new Map([
              ['1', { l: [3, 4, -1, -2] }],
              ['2', { l: [1, 1] }],
            ]),
          },
          edgeTable: { id: NETWORK_ID, columns: [], rows: new Map() },
        },
      } as any,
    })
    const { result } = renderState()
    act(() => result.current.selectKind(CustomGraphicsNameType.BarChart))
    act(() => result.current.updateProperties({ cy_type: 'STACKED' }))
    act(() => result.current.handleAttributesAndColorsUpdate(['l'], [], ''))

    expect(propertiesOf(result.current.buildValue()).cy_range).toEqual([-3, 7])
  })

  it('leaves the pie range alone', () => {
    const value = authored(CustomGraphicsNameType.PieChart)

    expect(propertiesOf(value).cy_range).toEqual([0, 1])
    expect('cy_autoRange' in propertiesOf(value)).toBe(false)
  })
})
