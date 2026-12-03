import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { DEFAULT_CUSTOM_GRAPHICS_POSITION } from '../../../models/VisualStyleModel/impl/defaultVisualStyle'
import { VisualPropertyValueRender } from '../Forms/VisualPropertyValueForm'
import { CustomGraphicPositionPicker } from './CustomGraphicPosition'

describe('CustomGraphicPositionPicker', () => {
  it('writes both anchors, the margins and the justification on Confirm', () => {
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
    fireEvent.change(screen.getByTestId('cg-position-justification'), {
      target: { value: 'right' },
    })
    expect(onValueChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))

    expect(onValueChange).toHaveBeenCalledWith({
      JUSTIFICATION: 'right',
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
