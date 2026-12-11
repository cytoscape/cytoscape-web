import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { ConfirmationDialog } from './ConfirmationDialog'

describe('ConfirmationDialog', () => {
  // Review on #1066: the dialog is portaled, but React events bubble through
  // the component tree; an option inside it must not click the WORKSPACE row
  // the dialog is rendered in (that row navigates)
  it('keeps clicks on extra content from reaching its parents', () => {
    const rowClick = vi.fn()
    render(
      <div onClick={rowClick}>
        <ConfirmationDialog
          open
          setOpen={vi.fn()}
          title="Remove Network"
          message="Remove it?"
          onConfirm={vi.fn()}
        >
          <input type="checkbox" data-testid="option" />
        </ConfirmationDialog>
      </div>,
    )

    fireEvent.click(screen.getByTestId('option'))

    expect(rowClick).not.toHaveBeenCalled()
  })

  it('renders without extra content', () => {
    render(
      <ConfirmationDialog
        open
        setOpen={vi.fn()}
        title="Remove Network"
        message="Remove it?"
        onConfirm={vi.fn()}
      />,
    )
    expect(screen.getByText('Remove it?')).toBeDefined()
  })
})
