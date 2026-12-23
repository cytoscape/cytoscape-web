import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { TableColumnMenu } from './TableColumnMenu'

const renderMenu = (isVirtual = false) => {
  const props = {
    anchorEl: document.body,
    open: true,
    isVirtual,
    onClose: vi.fn(),
    onSort: vi.fn(),
    onCopyValues: vi.fn(),
    onRename: vi.fn(),
    onDuplicate: vi.fn(),
    onDelete: vi.fn(),
  }
  render(<TableColumnMenu {...props} />)
  return props
}

describe('TableColumnMenu', () => {
  it('lists the actions in order', () => {
    renderMenu()
    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent),
    ).toEqual([
      'Sort A to Z',
      'Sort Z to A',
      'Copy Column Values',
      'Rename Column...',
      'Duplicate Column',
      'Delete Column',
    ])
  })

  it.each([
    ['Sort A to Z', 'onSort', ['asc']],
    ['Sort Z to A', 'onSort', ['desc']],
    ['Copy Column Values', 'onCopyValues', []],
    ['Rename Column...', 'onRename', []],
    ['Duplicate Column', 'onDuplicate', []],
    ['Delete Column', 'onDelete', []],
  ] as const)('%s closes the menu and runs its action', (name, prop, args) => {
    const props = renderMenu()
    fireEvent.click(screen.getByText(name))
    expect(props.onClose).toHaveBeenCalledTimes(1)
    expect(props[prop]).toHaveBeenCalledWith(...args)
  })

  it('only sorts by a virtual column and copies its values', () => {
    renderMenu(true)
    const enabled = screen
      .getAllByRole('menuitem')
      .filter((item) => item.getAttribute('aria-disabled') !== 'true')
    expect(enabled.map((item) => item.textContent)).toEqual([
      'Sort A to Z',
      'Sort Z to A',
      'Copy Column Values',
    ])
  })
})
