import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { useVisualStyleStore } from '../../../data/hooks/stores/VisualStyleStore'
import { DEFAULT_CUSTOM_GRAPHICS_POSITION } from '../../../models/VisualStyleModel/impl/defaultVisualStyle'
import {
  CustomGraphicsNameType,
  CustomGraphicsType,
} from '../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { VisualPropertyValueRender } from '../Forms/VisualPropertyValueForm'
import { CustomGraphicPositionPicker } from './CustomGraphicPosition'

const NONE: CustomGraphicsType = {
  type: 'none',
  name: CustomGraphicsNameType.None,
  properties: {},
}

describe('CustomGraphicPositionPicker', () => {
  it('disables Justification, which has no effect, and keeps its value', () => {
    const onValueChange = vi.fn()
    render(
      <CustomGraphicPositionPicker
        currentValue={{
          ...DEFAULT_CUSTOM_GRAPHICS_POSITION,
          JUSTIFICATION: 'left',
        }}
        onValueChange={onValueChange}
        closePopover={vi.fn()}
      />,
    )

    const select = screen.getByTestId(
      'cg-position-justification',
    ) as HTMLSelectElement
    expect(select.disabled).toBe(true)
    expect(
      screen.getByTestId('cg-position-justification-note').textContent,
    ).toMatch(/no effect/i)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    expect(onValueChange.mock.calls[0][0].JUSTIFICATION).toBe('left')
  })

  it('writes both anchors and the margins on Confirm', () => {
    const onValueChange = vi.fn()
    const closePopover = vi.fn()
    render(
      <CustomGraphicPositionPicker
        currentValue={DEFAULT_CUSTOM_GRAPHICS_POSITION}
        onValueChange={onValueChange}
        closePopover={closePopover}
      />,
    )

    fireEvent.click(screen.getByTestId('cg-position-entity-anchor-NE'))
    fireEvent.click(screen.getByTestId('cg-position-graphics-anchor-SW'))
    fireEvent.change(screen.getByTestId('cg-position-margin-x'), {
      target: { value: '5' },
    })
    fireEvent.change(screen.getByTestId('cg-position-margin-y'), {
      target: { value: '-2.5' },
    })
    expect(onValueChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))

    expect(onValueChange).toHaveBeenCalledWith({
      JUSTIFICATION: DEFAULT_CUSTOM_GRAPHICS_POSITION.JUSTIFICATION,
      MARGIN_X: 5,
      MARGIN_Y: -2.5,
      ENTITY_ANCHOR: 'NE',
      GRAPHICS_ANCHOR: 'SW',
    })
    expect(closePopover).toHaveBeenCalled()
  })

  it('offers all nine anchors for the node and for the graphic', () => {
    render(
      <CustomGraphicPositionPicker
        currentValue={null}
        onValueChange={vi.fn()}
        closePopover={vi.fn()}
      />,
    )

    expect(screen.getAllByTestId(/^cg-position-entity-anchor-/)).toHaveLength(9)
    expect(screen.getAllByTestId(/^cg-position-graphics-anchor-/)).toHaveLength(
      9,
    )
  })

  it('does not confirm a margin that is not a number', () => {
    const onValueChange = vi.fn()
    render(
      <CustomGraphicPositionPicker
        currentValue={DEFAULT_CUSTOM_GRAPHICS_POSITION}
        onValueChange={onValueChange}
        closePopover={vi.fn()}
      />,
    )

    fireEvent.change(screen.getByTestId('cg-position-margin-x'), {
      target: { value: '-' },
    })

    expect(
      (screen.getByRole('button', { name: 'Confirm' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
  })

  const renderForSlot = (graphic: CustomGraphicsType) => {
    useVisualStyleStore.setState({
      visualStyles: {
        net1: {
          nodeImageChart1: {
            name: 'nodeImageChart1',
            defaultValue: NONE,
            bypassMap: new Map([['n1', graphic]]),
          },
        } as any,
      },
    })
    render(
      <CustomGraphicPositionPicker
        currentValue={DEFAULT_CUSTOM_GRAPHICS_POSITION}
        onValueChange={vi.fn()}
        closePopover={vi.fn()}
        currentNetworkId="net1"
        vpName="nodeImageChartPosition1"
      />,
    )
  }

  it('notes that Position does not move a gradient in the paired slot', () => {
    renderForSlot({
      type: 'chart',
      name: CustomGraphicsNameType.RadialGradient,
      properties: {},
    })
    expect(screen.getByTestId('cg-position-gradient-note')).toBeTruthy()
  })

  it('shows no gradient note for an image slot', () => {
    renderForSlot({
      type: 'image',
      name: CustomGraphicsNameType.Image,
      properties: { url: 'https://e.com/a.png' },
    })
    expect(screen.queryByTestId('cg-position-gradient-note')).toBeNull()
  })
})

describe('VisualPropertyValueRender for the custom graphics properties', () => {
  it('renders a position as its two anchors', () => {
    render(
      <VisualPropertyValueRender
        vpName="nodeImageChartPosition1"
        vpValueType="customGraphicPosition"
        value={{
          ...DEFAULT_CUSTOM_GRAPHICS_POSITION,
          ENTITY_ANCHOR: 'NE',
          GRAPHICS_ANCHOR: 'SW',
        }}
      />,
    )

    expect(
      screen.getByTestId('cg-position-render').getAttribute('aria-label'),
    ).toBe('Node NE, graphic SW')
  })

  it('marks the node anchor and the graphic anchor', () => {
    render(
      <VisualPropertyValueRender
        vpName="nodeImageChartPosition1"
        vpValueType="customGraphicPosition"
        value={{
          ...DEFAULT_CUSTOM_GRAPHICS_POSITION,
          ENTITY_ANCHOR: 'NE',
          GRAPHICS_ANCHOR: 'SW',
        }}
      />,
    )

    expect(screen.getByTestId('cg-position-render-cell-NE').dataset.mark).toBe(
      'entity',
    )
    expect(screen.getByTestId('cg-position-render-cell-SW').dataset.mark).toBe(
      'graphics',
    )
    expect(screen.getByTestId('cg-position-render-cell-C').dataset.mark).toBe(
      'none',
    )
  })

  it('marks one cell for both anchors when they match', () => {
    render(
      <VisualPropertyValueRender
        vpName="nodeImageChartPosition1"
        vpValueType="customGraphicPosition"
        value={DEFAULT_CUSTOM_GRAPHICS_POSITION}
      />,
    )

    const { ENTITY_ANCHOR } = DEFAULT_CUSTOM_GRAPHICS_POSITION
    expect(
      screen.getByTestId(`cg-position-render-cell-${ENTITY_ANCHOR}`).dataset
        .mark,
    ).toBe('both')
  })

  it('renders a size as a number', () => {
    render(
      <VisualPropertyValueRender
        vpName="nodeImageChartSize1"
        vpValueType="number"
        value={42}
      />,
    )

    expect(screen.getByText('42')).toBeTruthy()
  })
})
