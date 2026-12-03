/**
 * The properties editor that opens after a create (Q-18): each committed
 * field is one "Modify Annotation" undo entry.
 */
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createAnnotation } from '../../../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../../../data/hooks/stores/AnnotationStore'
import { useUndoStore } from '../../../../data/hooks/stores/UndoStore'
import { AddAnnotationButton } from '../../../FloatingToolBar/AddAnnotationButton'
import {
  ANNOTATION_PROPERTIES_TESTID,
  AnnotationPropertiesPanel,
} from './AnnotationPropertiesPanel'

vi.mock('../../../../data/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../data/db')>()
  const mocked: Record<string, any> = { ...actual }
  for (const key of Object.keys(actual)) {
    if (
      key.startsWith('put') ||
      key.startsWith('delete') ||
      key.startsWith('clear')
    ) {
      mocked[key] = vi.fn().mockResolvedValue(undefined)
    }
  }
  return mocked
})

const NET = 'annotation-properties-net'

const only = () => useAnnotationStore.getState().get(NET)[0]
const lastUndo = () =>
  useUndoStore.getState().undoRedoStacks[NET]?.undoStack.at(-1)?.description

describe('AnnotationPropertiesPanel', () => {
  beforeEach(() => {
    act(() => {
      useUndoStore.getState().deleteAllStacks()
      useAnnotationStore.getState().remove(NET)
      useAnnotationStore.getState().load(NET, [])
      useAnnotationStore.setState({
        lastStyles: {},
        creating: undefined,
        selected: {},
        propertiesOpen: false,
      })
    })
  })

  const createShape = (): void => {
    act(() => {
      createAnnotation(NET, {
        type: 'BoundedText',
        x: 0,
        y: 0,
        style: { fillColor: -65536 },
      })
    })
  }

  it('opens on the new annotation after a create and closes on its button', () => {
    render(<AnnotationPropertiesPanel networkId={NET} />)
    expect(screen.queryByTestId(ANNOTATION_PROPERTIES_TESTID)).toBeNull()
    createShape()
    const panel = screen.getByTestId(ANNOTATION_PROPERTIES_TESTID)
    expect(panel.getAttribute('data-annotation')).toBe(only().uuid)
    expect(panel.textContent).toContain('Bounded Text Annotation')
    fireEvent.click(screen.getByTestId('annotation-properties-close'))
    expect(screen.queryByTestId(ANNOTATION_PROPERTIES_TESTID)).toBeNull()
    expect(useAnnotationStore.getState().propertiesOpen).toBe(false)
  })

  it('writes the text on blur, joining lines as Desktop does, and the name follows', () => {
    render(<AnnotationPropertiesPanel networkId={NET} />)
    createShape()
    const text = screen.getByTestId('annotation-prop-text')
    fireEvent.change(text, { target: { value: 'First\nSecond' } })
    expect(only().fields['text']).toBe('Text')
    fireEvent.blur(text)
    expect(only().fields['text']).toBe('First\\nSecond')
    expect(only().fields['name']).toBe('First')
    expect(lastUndo()).toBe('Modify Annotation')
  })

  it('does not write a value holding | or =', () => {
    render(<AnnotationPropertiesPanel networkId={NET} />)
    createShape()
    const name = screen.getByTestId('annotation-prop-name')
    fireEvent.change(name, { target: { value: 'a=b' } })
    expect(
      screen.getByText('Desktop annotations cannot store | or =.'),
    ).toBeTruthy()
    fireEvent.blur(name)
    expect(only().fields['name']).toBe('Text')
    expect(lastUndo()).toBe('Create Bounded Text Annotation')
  })

  it('unticking Fill removes the fill colour', () => {
    render(<AnnotationPropertiesPanel networkId={NET} />)
    createShape()
    expect(only().fields['fillColor']).toBe(-65536)
    fireEvent.click(screen.getByTestId('annotation-prop-fill'))
    expect(only().fields['fillColor']).toBeUndefined()
  })

  it('a colour writes once, when the picker closes', () => {
    render(<AnnotationPropertiesPanel networkId={NET} />)
    createShape()
    const color = screen.getByTestId(
      'annotation-prop-color',
    ) as HTMLInputElement
    const undos = () => useUndoStore.getState().undoRedoStacks[NET].undoStack
    const before = undos().length
    act(() => {
      color.value = '#00ff00'
      color.dispatchEvent(new Event('change'))
    })
    expect(only().fields['color']).toBe(-16711936)
    expect(undos()).toHaveLength(before + 1)
  })

  it('a colour well keeps writing after its value changes', () => {
    render(<AnnotationPropertiesPanel networkId={NET} />)
    createShape()
    const pick = (hex: string): void => {
      const color = screen.getByTestId(
        'annotation-prop-color',
      ) as HTMLInputElement
      act(() => {
        color.value = hex
        color.dispatchEvent(new Event('change'))
      })
    }
    pick('#00ff00')
    expect(only().fields['color']).toBe(-16711936)
    pick('#0000ff')
    expect(only().fields['color']).toBe(-16776961)
  })

  it('a numeric field rejects text and clamps to Desktop ranges', () => {
    render(<AnnotationPropertiesPanel networkId={NET} />)
    createShape()
    const opacity = screen.getByTestId('annotation-prop-fillOpacity')
    fireEvent.change(opacity, { target: { value: 'abc' } })
    fireEvent.blur(opacity)
    expect(only().fields['fillOpacity']).toBe(100)
    fireEvent.change(opacity, { target: { value: '250' } })
    fireEvent.keyDown(opacity, { key: 'Enter' })
    expect(only().fields['fillOpacity']).toBe(100)
    fireEvent.change(opacity, { target: { value: '40' } })
    fireEvent.keyDown(opacity, { key: 'Enter' })
    expect(only().fields['fillOpacity']).toBe(40)
  })
})

describe('AddAnnotationButton', () => {
  beforeEach(() => {
    act(() => {
      useAnnotationStore.setState({ creating: undefined })
    })
  })

  it('picks a type into create mode; a second press cancels', () => {
    render(<AddAnnotationButton />)
    fireEvent.click(screen.getByTestId('add-annotation-button'))
    fireEvent.click(screen.getByTestId('add-annotation-Arrow'))
    expect(useAnnotationStore.getState().creating).toEqual({ type: 'Arrow' })
    const button = screen.getByTestId('add-annotation-button')
    expect(button.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button)
    expect(useAnnotationStore.getState().creating).toBeUndefined()
  })
})
