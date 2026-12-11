import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { NodeVisualPropertyName } from '../../../models/VisualStyleModel/VisualPropertyName'

import { NumberInput } from './Number'

describe('NumberInput', () => {
  const renderInput = () => {
    const onValueChange = vi.fn()
    render(
      <NumberInput
        currentValue={1}
        onValueChange={onValueChange}
        closePopover={vi.fn()}
        currentNetworkId="net-1"
        vpName={NodeVisualPropertyName.NodeBorderWidth}
      />,
    )
    return {
      onValueChange,
      input: screen
        .getByTestId('number-input-textfield')
        .querySelector('input') as HTMLInputElement,
      confirm: screen.getByTestId(
        'number-input-confirm-button',
      ) as HTMLButtonElement,
    }
  }

  it.each(['Infinity', '1e400'])(
    'rejects %s, which is not a finite number',
    (text) => {
      const { onValueChange, input, confirm } = renderInput()

      fireEvent.change(input, { target: { value: text } })

      expect(input.getAttribute('aria-invalid')).toBe('true')
      expect(confirm.disabled).toBe(true)
      fireEvent.click(confirm)
      expect(onValueChange).not.toHaveBeenCalled()
    },
  )

  it('rejects a negative number', () => {
    const { input, confirm } = renderInput()

    fireEvent.change(input, { target: { value: '-5' } })

    expect(confirm.disabled).toBe(true)
  })

  it('confirms a normal number', () => {
    const { onValueChange, input, confirm } = renderInput()

    fireEvent.change(input, { target: { value: '5' } })

    expect(input.getAttribute('aria-invalid')).toBe('false')
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)
    expect(onValueChange).toHaveBeenCalledWith(5)
  })
})
