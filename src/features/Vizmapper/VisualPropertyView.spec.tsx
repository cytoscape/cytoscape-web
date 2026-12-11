import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import {
  VisualProperty,
  VisualPropertyValueType,
} from '../../models/VisualStyleModel'
import {
  CustomGraphicsNameType,
  CustomGraphicsType,
} from '../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { VisualPropertyView } from './VisualPropertyView'

vi.mock('./Forms/DefaultValueForm', () => ({ DefaultValueForm: () => null }))
vi.mock('./Forms/MappingForm', () => ({ MappingForm: () => null }))
vi.mock('./Forms/BypassForm', () => ({ BypassForm: () => null }))

const graphic = (name: string, type = 'chart'): CustomGraphicsType =>
  ({ type, name, properties: {} }) as CustomGraphicsType

const NONE = graphic(CustomGraphicsNameType.None, 'none')
const PIE = graphic(CustomGraphicsNameType.PieChart)
const IMAGE = graphic(CustomGraphicsNameType.Image, 'image')

const slot = (
  defaultValue: CustomGraphicsType,
  bypasses: CustomGraphicsType[] = [],
): VisualProperty<VisualPropertyValueType> =>
  ({
    name: 'nodeImageChart1',
    displayName: 'Image/Chart 1',
    type: 'customGraphic',
    group: 'node',
    defaultValue,
    bypassMap: new Map(bypasses.map((value, i) => [`n${i}`, value])),
  }) as unknown as VisualProperty<VisualPropertyValueType>

const renderRow = (visualProperty: VisualProperty<VisualPropertyValueType>) =>
  render(
    <VisualPropertyView
      currentNetworkId="net1"
      visualProperty={visualProperty}
    />,
  )

describe('VisualPropertyView Desktop image warning', () => {
  it('is absent on a slot that holds only charts', () => {
    renderRow(slot(PIE, [NONE]))
    expect(screen.queryByTestId('vp-desktop-image-warning')).toBeNull()
  })

  it('is absent on an empty slot', () => {
    renderRow(slot(NONE))
    expect(screen.queryByTestId('vp-desktop-image-warning')).toBeNull()
  })

  it('shows on a slot whose default is an image', () => {
    renderRow(slot(IMAGE))
    expect(screen.getByTestId('vp-desktop-image-warning')).toBeTruthy()
  })

  it('shows on a slot with an image bypass', () => {
    renderRow(slot(PIE, [IMAGE]))
    expect(screen.getByTestId('vp-desktop-image-warning')).toBeTruthy()
  })
})
