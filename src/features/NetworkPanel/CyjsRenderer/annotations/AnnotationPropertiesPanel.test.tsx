/**
 * The properties editor that opens after a create: each committed
 * field is one "Modify Annotation" undo entry.
 */
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createAnnotation } from '../../../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../../../data/hooks/stores/AnnotationStore'
import { useUndoStore } from '../../../../data/hooks/stores/UndoStore'
import { useWorkspaceStore } from '../../../../data/hooks/stores/WorkspaceStore'
import { useUndoStack } from '../../../../data/hooks/useUndoStack'
import { hexToColor } from '../../../../models/AnnotationModel'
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

  /** Types `value` into a numeric field and presses Enter. */
  const enter = (field: string, value: string): void => {
    const input = screen.getByTestId(`annotation-prop-${field}`)
    fireEvent.change(input, { target: { value } })
    fireEvent.keyDown(input, { key: 'Enter' })
  }
  /** Picks `hex` in a colour well; the picker closes at once. */
  const pickColor = (field: string, hex: string): void => {
    const well = screen.getByTestId(
      `annotation-prop-${field}`,
    ) as HTMLInputElement
    act(() => {
      well.value = hex
      well.dispatchEvent(new Event('change'))
    })
  }
  const undo = (): void => {
    const { result } = renderHook(() => useUndoStack())
    act(() => {
      result.current.undoLastEdit()
    })
  }

  it.each(['brightness', 'contrast'])(
    'an image %s clamps to -100..100, one undo entry per commit, undo restores it',
    (field) => {
      render(<AnnotationPropertiesPanel networkId={NET} />)
      act(() => {
        useWorkspaceStore.getState().setCurrentNetworkId(NET)
        createAnnotation(NET, {
          type: 'Image',
          x: 0,
          y: 0,
          url: 'https://example.org/a.png',
          width: 120,
          height: 60,
        })
      })
      const input = screen.getByTestId(
        `annotation-prop-${field}`,
      ) as HTMLInputElement
      expect(input.value).toBe('0')
      const undos = () => useUndoStore.getState().undoRedoStacks[NET].undoStack
      const before = undos().length
      enter(field, '-250')
      expect(only().fields[field]).toBe(-100)
      enter(field, '250')
      expect(only().fields[field]).toBe(100)
      enter(field, '30')
      expect(only().fields[field]).toBe(30)
      expect(undos()).toHaveLength(before + 3)
      expect(lastUndo()).toBe('Modify Annotation')
      undo()
      expect(only().fields[field]).toBe(100)
    },
  )

  describe('arrow line opacity and head colours', () => {
    const RED_HALF = hexToColor('#ff0000', 128)
    const arrow = () =>
      useAnnotationStore
        .getState()
        .get(NET)
        .find((a) => a.type === 'Arrow')!

    const createArrow = (): void => {
      act(() => {
        const source = createAnnotation(NET, { type: 'Shape', x: 0, y: 0 })!
        createAnnotation(NET, {
          type: 'Arrow',
          source,
          target: { kind: 'point', x: 300, y: 300 },
          x: 0,
          y: 0,
          style: { lineColor: hexToColor('#ff0000') },
        })
      })
    }
    const value = (field: string): string =>
      (screen.getByTestId(`annotation-prop-${field}`) as HTMLInputElement).value

    it('line opacity changes only the alpha byte of lineColor', () => {
      render(<AnnotationPropertiesPanel networkId={NET} />)
      createArrow()
      expect(value('lineOpacity')).toBe('100')
      enter('lineOpacity', '50')
      expect(arrow().fields['lineColor']).toBe(RED_HALF)
      expect(value('lineOpacity')).toBe('50')
      expect(value('lineColor')).toBe('#ff0000')
      enter('lineOpacity', '150')
      expect(arrow().fields['lineColor']).toBe(hexToColor('#ff0000'))
      expect(lastUndo()).toBe('Modify Annotation')
    })

    it.each(['source', 'target'])(
      'an unset %s head shows lineColor; a pick keeps the shown alpha',
      (end) => {
        render(<AnnotationPropertiesPanel networkId={NET} />)
        createArrow()
        enter('lineOpacity', '50')
        expect(arrow().fields[`${end}Color`]).toBeUndefined()
        expect(value(`${end}Color`)).toBe('#ff0000')
        expect(value(`${end}Opacity`)).toBe('50')
        pickColor(`${end}Color`, '#00ff00')
        expect(arrow().fields[`${end}Color`]).toBe(hexToColor('#00ff00', 128))
        expect(lastUndo()).toBe('Modify Annotation')
        // The opacity reads the colour just picked, not the stale lineColor.
        enter(`${end}Opacity`, '25')
        expect(arrow().fields[`${end}Color`]).toBe(hexToColor('#00ff00', 64))
        // A later pick keeps the alpha just written.
        pickColor(`${end}Color`, '#0000ff')
        expect(arrow().fields[`${end}Color`]).toBe(hexToColor('#0000ff', 64))
        expect(arrow().fields['lineColor']).toBe(RED_HALF)
      },
    )

    it('an unset head opacity writes the line colour with the new alpha', () => {
      render(<AnnotationPropertiesPanel networkId={NET} />)
      createArrow()
      enter('targetOpacity', '50')
      expect(arrow().fields['targetColor']).toBe(RED_HALF)
      expect(arrow().fields['sourceColor']).toBeUndefined()
    })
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
