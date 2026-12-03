import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { AnnotationContextMenu } from './AnnotationContextMenu'

const backdrop = (): HTMLElement => {
  const el = document.querySelector('.MuiModal-backdrop')
  if (!(el instanceof HTMLElement)) throw new Error('no backdrop')
  return el
}

describe('AnnotationContextMenu', () => {
  it('closes on a mouse-down outside the menu', () => {
    const onClose = vi.fn()
    render(
      <AnnotationContextMenu
        anchor={{ top: 10, left: 10 }}
        networkId="n1"
        onClose={onClose}
      />,
    )
    fireEvent.mouseDown(backdrop())
    expect(onClose).toHaveBeenCalled()
  })

  it('closes on a right-click outside the menu', () => {
    const onClose = vi.fn()
    render(
      <AnnotationContextMenu
        anchor={{ top: 10, left: 10 }}
        networkId="n1"
        onClose={onClose}
      />,
    )
    fireEvent.contextMenu(backdrop())
    expect(onClose).toHaveBeenCalled()
  })

  it('stays open on a mouse-down on an item', () => {
    const onClose = vi.fn()
    const { getByTestId } = render(
      <AnnotationContextMenu
        anchor={{ top: 10, left: 10 }}
        networkId="n1"
        onClose={onClose}
      />,
    )
    fireEvent.mouseDown(getByTestId('annotation-menu-front'))
    expect(onClose).not.toHaveBeenCalled()
  })
})
