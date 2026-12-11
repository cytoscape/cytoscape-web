import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { useAnnotationStore } from '../../../../data/hooks/stores/AnnotationStore'
import { UUID_A } from '../../../../models/AnnotationModel/impl/testFixtures'
import {
  AnnotationCreateHint,
  ARROW_MISS_HINT,
  createHint,
  SELECTION_HINT,
} from './AnnotationCreateHint'

const NET = 'annotation-hint-net'

describe('AnnotationCreateHint', () => {
  afterEach(() => {
    act(() => {
      useAnnotationStore.setState({ creating: undefined, selected: {} })
    })
  })

  const show = () =>
    render(<AnnotationCreateHint networkId={NET} background={() => '#fff'} />)

  it('names the annotations an arrow can start from', () => {
    expect(createHint({ type: 'Arrow' })).toBe(
      'Click a text, shape or image to start the arrow (Esc to cancel)',
    )
  })

  it('says a Shape or Bounded Text can be dragged to size', () => {
    expect(createHint({ type: 'Shape' })).toContain('drag to draw')
    expect(createHint({ type: 'BoundedText' })).toContain('drag to draw')
    expect(createHint({ type: 'Text' })).not.toContain('drag')
  })

  it('shows nothing with no create pending and nothing selected', () => {
    show()
    expect(screen.queryByTestId('annotation-create-hint')).toBeNull()
    expect(screen.queryByTestId('annotation-selection-hint')).toBeNull()
  })

  it('says why a first arrow click off every annotation did nothing', () => {
    act(() => {
      useAnnotationStore.getState().setCreating({ type: 'Arrow', missed: true })
    })
    show()
    expect(screen.getByTestId('annotation-create-miss').textContent).toBe(
      ARROW_MISS_HINT,
    )
    expect(screen.getByRole('alert')).toBeTruthy()
  })

  it('mentions the Shift/Cmd rubber band while an annotation is selected', () => {
    act(() => {
      useAnnotationStore.getState().setSelected(NET, [UUID_A])
    })
    show()
    const hint = screen.getByTestId('annotation-selection-hint')
    expect(hint.textContent).toBe(SELECTION_HINT)
    expect(SELECTION_HINT).toMatch(/Shift- or Ctrl\/⌘-drag/)
  })
})
