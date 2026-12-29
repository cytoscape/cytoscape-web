import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import VisualStyleFn, {
  VisualProperty,
  VisualPropertyValueType,
} from '../../models/VisualStyleModel'
import { getDefaultVisualStyle } from '../../models/VisualStyleModel/impl/defaultVisualStyle'
import { CustomGraphicsNameType } from '../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { CustomGraphicsSection } from './CustomGraphicsSection'
import {
  getStyleDependencies,
  useVisualStyleStore,
} from '../../data/hooks/stores/VisualStyleStore'

// The rows pull in the undo stack and the mapping forms; the section only
// decides which rows exist.
vi.mock('./VisualPropertyView', () => ({
  VisualPropertyView: (props: {
    visualProperty: VisualProperty<VisualPropertyValueType>
  }) => <div data-testid={`vp-row-${props.visualProperty.name}`} />,
}))

const NETWORK_ID = 'net1'

const nodeVps = (
  edit?: (style: ReturnType<typeof getDefaultVisualStyle>) => void,
) => {
  const style = getDefaultVisualStyle()
  edit?.(style)
  return VisualStyleFn.nodeVisualProperties(style)
}

const slotRows = () =>
  screen
    .queryAllByTestId(/^vp-row-nodeImageChart[1-9]$/)
    .map((row) => row.getAttribute('data-testid'))

const renderSection = (vps = nodeVps()) =>
  render(<CustomGraphicsSection networkId={NETWORK_ID} nodeVps={vps} />)

describe('CustomGraphicsSection', () => {
  beforeEach(() => {
    useVisualStyleStore.getState().deleteAll()
    useVisualStyleStore.getState().bindNetworkStyle(NETWORK_ID)
  })

  it('shows slot 1 alone for a style with no custom graphics', () => {
    renderSection()

    expect(slotRows()).toEqual(['vp-row-nodeImageChart1'])
  })

  it('shows every populated slot: default, mapping or bypass', () => {
    renderSection(
      nodeVps((style) => {
        style.nodeImageChart6.defaultValue = {
          type: 'chart',
          name: CustomGraphicsNameType.LineChart,
          properties: { cy_dataColumns: ['a'] },
        }
        style.nodeImageChart3.bypassMap = new Map([
          ['n1', style.nodeImageChart6.defaultValue],
        ])
        style.nodeImageChart8.mapping = {
          type: 'passthrough',
          attribute: 'url',
          visualPropertyType: 'customGraphic',
          defaultValue: style.nodeImageChart8.defaultValue,
        } as any
      }),
    )

    expect(slotRows()).toEqual([
      'vp-row-nodeImageChart1',
      'vp-row-nodeImageChart3',
      'vp-row-nodeImageChart6',
      'vp-row-nodeImageChart8',
    ])
  })

  it('adds the lowest hidden slot, up to nine', () => {
    renderSection()
    const add = screen.getByTestId('add-custom-graphic-slot')

    fireEvent.click(add)
    expect(slotRows()).toEqual([
      'vp-row-nodeImageChart1',
      'vp-row-nodeImageChart2',
    ])

    for (let i = 0; i < 7; i++) fireEvent.click(add)
    expect(slotRows()).toHaveLength(9)
    expect((add as HTMLButtonElement).disabled).toBe(true)
  })

  it('pairs each slot with its Size and Position rows behind a toggle', () => {
    renderSection()

    expect(screen.queryByTestId('vp-row-nodeImageChartSize1')).toBeNull()
    fireEvent.click(
      screen.getByTestId('custom-graphic-slot-1-placement-toggle'),
    )

    expect(screen.getByTestId('vp-row-nodeImageChartSize1')).toBeTruthy()
    expect(screen.getByTestId('vp-row-nodeImageChartPosition1')).toBeTruthy()
  })

  it('Lock Size to Node is on by default and writes nodeCustomGraphicsSizeSync', () => {
    renderSection()
    const lock = screen.getByTestId(
      'custom-graphics-size-sync-checkbox',
    ) as HTMLInputElement
    const input = (lock.querySelector('input') ?? lock) as HTMLInputElement

    expect(input.checked).toBe(true)
    fireEvent.click(input)

    expect(
      getStyleDependencies(useVisualStyleStore.getState(), NETWORK_ID)
        .nodeCustomGraphicsSizeSync,
    ).toBe(false)
  })
})
