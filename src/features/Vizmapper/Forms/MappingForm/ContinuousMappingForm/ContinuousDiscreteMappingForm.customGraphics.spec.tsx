// Q-70: a continuous mapping on Image/Chart n or Image/Chart Position n is
// edited in the Continuous-Discrete editor. Each region (every handle, and
// the below-min and above-max boxes) picks its graphic in the Custom
// Graphics dialog or its position in the Position editor.

import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { IdType } from '../../../../../models/IdType'
import {
  NodeVisualPropertyName,
  VisualProperty,
  VisualPropertyValueType,
  VisualPropertyValueTypeName,
} from '../../../../../models/VisualStyleModel'
import {
  ContinuousMappingFunction,
  MappingFunctionType,
} from '../../../../../models/VisualStyleModel/VisualMappingFunction'
import {
  CustomGraphicsNameType,
  CustomGraphicsPositionType,
  CustomGraphicsType,
} from '../../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { VisualPropertyGroup } from '../../../../../models/VisualStyleModel/VisualPropertyGroup'
import { ContinuousDiscreteMappingForm } from './ContinuousDiscreteMappingForm'

const setContinuousMappingValues = vi.fn()

vi.mock('../../../../../data/hooks/stores/VisualStyleStore', () => ({
  useVisualStyleStore: (selector: (state: unknown) => unknown) =>
    selector({ setContinuousMappingValues, visualStyles: {} }),
}))

vi.mock('../../../../../data/hooks/useUndoStack', () => ({
  useUndoStack: () => ({ postEdit: vi.fn() }),
}))

const NETWORK_ID: IdType = 'continuous-custom-graphics'

const position = (
  anchor: CustomGraphicsPositionType['ENTITY_ANCHOR'],
): CustomGraphicsPositionType => ({
  JUSTIFICATION: 'center',
  MARGIN_X: 0,
  MARGIN_Y: 0,
  ENTITY_ANCHOR: anchor,
  GRAPHICS_ANCHOR: 'C',
})

const image = (url: string): CustomGraphicsType => ({
  type: 'image',
  name: CustomGraphicsNameType.Image,
  properties: { url },
})

const property = (
  name: NodeVisualPropertyName,
  type: VisualPropertyValueTypeName,
  values: [VisualPropertyValueType, VisualPropertyValueType],
): VisualProperty<VisualPropertyValueType> => {
  const min = { value: 0, vpValue: values[0] }
  const max = { value: 100, vpValue: values[1] }
  const mapping: ContinuousMappingFunction = {
    type: MappingFunctionType.Continuous,
    attribute: 'BetweennessCentrality',
    visualPropertyType: type,
    defaultValue: values[0],
    min,
    max,
    controlPoints: [min, max],
    ltMinVpValue: values[0],
    gtMaxVpValue: values[1],
  }
  return {
    name,
    group: VisualPropertyGroup.Node,
    type,
    displayName: name,
    defaultValue: values[0],
    mapping,
    bypassMap: new Map(),
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  setContinuousMappingValues.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('ContinuousDiscreteMappingForm on custom graphics (Q-70)', () => {
  it('picks a region position in the Position editor', () => {
    render(
      <ContinuousDiscreteMappingForm
        currentNetworkId={NETWORK_ID}
        visualProperty={property(
          NodeVisualPropertyName.NodeImageChartPosition2,
          VisualPropertyValueTypeName.CustomGraphicPosition,
          [position('N'), position('S')],
        )}
      />,
    )
    // Two handles, the below-min box and the above-max box
    const regions = screen.getAllByTestId('cg-position-render')
    expect(regions).toHaveLength(4)

    fireEvent.click(regions[1])
    const picker = screen.getByTestId('cg-position-picker')
    fireEvent.click(within(picker).getByTestId('cg-position-entity-anchor-E'))
    fireEvent.click(within(picker).getByRole('button', { name: 'Confirm' }))
    act(() => {
      vi.advanceTimersByTime(250)
    })

    const calls = setContinuousMappingValues.mock.calls
    const [, , , max, controlPoints] = calls[calls.length - 1]
    expect(max.vpValue.ENTITY_ANCHOR).toBe('E')
    expect(controlPoints[1].vpValue.ENTITY_ANCHOR).toBe('E')
    expect(controlPoints[0].vpValue.ENTITY_ANCHOR).toBe('N')
  })

  it('picks a region graphic in the Custom Graphics dialog', () => {
    const { container } = render(
      <ContinuousDiscreteMappingForm
        currentNetworkId={NETWORK_ID}
        visualProperty={property(
          NodeVisualPropertyName.NodeImageChart2,
          VisualPropertyValueTypeName.CustomGraphic,
          [image('https://e.com/low.png'), image('https://e.com/high.png')],
        )}
      />,
    )
    // Two handles, the below-min box and the above-max box
    const low = container.querySelectorAll('img[src="https://e.com/low.png"]')
    const high = container.querySelectorAll('img[src="https://e.com/high.png"]')
    expect([low.length, high.length]).toEqual([2, 2])

    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(low[0])
    expect(screen.getAllByRole('dialog')).not.toHaveLength(0)
  })
})
