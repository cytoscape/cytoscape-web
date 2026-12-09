import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { useTableStore } from '../../../../../data/hooks/stores/TableStore'
import { useWorkspaceStore } from '../../../../../data/hooks/stores/WorkspaceStore'
import { CustomGraphicsType } from '../../../../../models/VisualStyleModel'
import {
  CustomGraphicsNameType,
  CustomGraphicsTypeType,
} from '../../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { useCustomGraphicState } from './useCustomGraphicState'

// Pie and donut charts read one value per column. A list column carried over
// from a bar chart would draw an empty or wrong pie, so a switch drops it.

const NETWORK_ID = 'net1'

const renderState = (initialValue: CustomGraphicsType | null) =>
  renderHook(() => useCustomGraphicState({ open: true, initialValue }))

const barValue = (columns: string[], colors: string[]): CustomGraphicsType => ({
  type: CustomGraphicsTypeType.Chart,
  name: CustomGraphicsNameType.BarChart,
  properties: {
    cy_dataColumns: columns,
    cy_colors: colors,
    cy_colorScheme: 'CUSTOM',
  },
})

describe('useCustomGraphicState list columns on a pie or donut', () => {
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
              { name: 'list', type: 'list_of_double' },
              { name: 'b', type: 'integer' },
            ],
            rows: new Map([
              ['1', { a: 1, list: [1, 2], b: 3 }],
              ['2', { a: 2, list: [3, 4], b: 4 }],
            ]),
          },
          edgeTable: { id: NETWORK_ID, columns: [], rows: new Map() },
        },
      } as any,
    })
  })

  it('drops a list column and its colour when a new bar chart becomes a pie', () => {
    const { result } = renderState(null)
    act(() => result.current.selectKind(CustomGraphicsNameType.BarChart))
    act(() =>
      result.current.handleAttributesAndColorsUpdate(
        ['a', 'list', 'b'],
        ['#FF0000', '#00FF00', '#0000FF'],
        'CUSTOM',
      ),
    )

    act(() => result.current.selectKind(CustomGraphicsNameType.PieChart))

    expect(result.current.currentProps.cy_dataColumns).toEqual(['a', 'b'])
    expect(result.current.currentProps.cy_colors).toEqual([
      '#FF0000',
      '#0000FF',
    ])
    expect(result.current.isComplete).toBe(true)
  })

  it('disables Confirm when a new bar chart with only a list column becomes a pie', () => {
    const { result } = renderState(null)
    act(() => result.current.selectKind(CustomGraphicsNameType.BarChart))
    act(() =>
      result.current.handleAttributesAndColorsUpdate(
        ['list'],
        ['#00FF00'],
        'CUSTOM',
      ),
    )

    act(() => result.current.selectKind(CustomGraphicsNameType.PieChart))

    expect(result.current.currentProps.cy_dataColumns).toEqual([])
    expect(result.current.currentProps.cy_colors).toEqual([])
    expect(result.current.isComplete).toBe(false)
  })

  it('drops a list column when an edited bar chart becomes a donut', () => {
    const { result } = renderState(
      barValue(['list', 'b'], ['#00FF00', '#0000FF']),
    )

    act(() => result.current.selectKind(CustomGraphicsNameType.RingChart))

    expect(result.current.currentProps.cy_dataColumns).toEqual(['b'])
    expect(result.current.currentProps.cy_colors).toEqual(['#0000FF'])
    expect(result.current.isComplete).toBe(true)
  })

  it('disables Confirm when an edited list-only bar chart becomes a pie', () => {
    const { result } = renderState(barValue(['list'], ['#00FF00']))

    act(() => result.current.selectKind(CustomGraphicsNameType.PieChart))

    expect(result.current.currentProps.cy_dataColumns).toEqual([])
    expect(result.current.isComplete).toBe(false)
  })

  it('keeps list columns between bar and line charts', () => {
    const { result } = renderState(
      barValue(['list', 'b'], ['#00FF00', '#0000FF']),
    )

    act(() => result.current.selectKind(CustomGraphicsNameType.LineChart))

    expect(result.current.currentProps.cy_dataColumns).toEqual(['list', 'b'])
    expect(result.current.currentProps.cy_colors).toEqual([
      '#00FF00',
      '#0000FF',
    ])
  })
})
