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
  within,
} from '@testing-library/react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createAnnotation } from '../../../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../../../data/hooks/stores/AnnotationStore'
import { useUndoStore } from '../../../../data/hooks/stores/UndoStore'
import { useWorkspaceStore } from '../../../../data/hooks/stores/WorkspaceStore'
import { useUndoStack } from '../../../../data/hooks/useUndoStack'
import { hexToColor } from '../../../../models/AnnotationModel'
import {
  arrow as arrowString,
  CLASS,
  pipe,
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from '../../../../models/AnnotationModel/impl/testFixtures'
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

  it('keeps typed text holding = on blur, as the inline text box does', () => {
    render(<AnnotationPropertiesPanel networkId={NET} />)
    createShape()
    const text = screen.getByTestId('annotation-prop-text') as HTMLInputElement
    fireEvent.change(text, { target: { value: 'p = 0.05' } })
    fireEvent.blur(text)
    expect(text.value).toBe('p = 0.05')
    expect(
      screen.getByText('Desktop annotations cannot store | or =.'),
    ).toBeTruthy()
    expect(only().fields['text']).toBe('Text')
    // Escape still restores the stored text.
    fireEvent.keyDown(text, { key: 'Escape' })
    expect(text.value).toBe('Text')
  })

  describe('shape fill modes', () => {
    const FIXTURE = path.resolve(
      'test/fixtures/annotations/groups-gradient-both-canvases.valid.cx2',
    )
    const GRADIENT_UUID = '9d09401e-466c-4407-81df-bcddcd04e765'
    const GRADIENT = 'lingrad(0.0,0.0;1.0,0.0;0.0,-1;1.0,-52429)'
    const undos = () =>
      useUndoStore.getState().undoRedoStacks[NET]?.undoStack ?? []
    const byUuid = (uuid: string) =>
      useAnnotationStore
        .getState()
        .get(NET)
        .find((a) => a.uuid === uuid)!

    /** Loads raw `__Annotations` strings and opens the panel on `uuid`. */
    const openOn = (raw: readonly string[], uuid: string): void => {
      act(() => {
        useWorkspaceStore.getState().setCurrentNetworkId(NET)
        useAnnotationStore.getState().load(NET, [...raw])
        useAnnotationStore.getState().setSelected(NET, [uuid])
        useAnnotationStore.getState().setPropertiesOpen(true)
      })
      render(<AnnotationPropertiesPanel networkId={NET} />)
    }
    const openFixtureGradient = (): void => {
      const cx2 = JSON.parse(readFileSync(FIXTURE, 'utf8')) as any[]
      const attributes = cx2.find((a) => a.networkAttributes)
      openOn(attributes.networkAttributes[0].__Annotations, GRADIENT_UUID)
    }
    const shown = (field: string): string =>
      screen.getByTestId(`annotation-prop-${field}`).textContent ?? ''
    /** Opens the select `field` and clicks the option `label`. */
    const choose = (field: string, label: string): void => {
      fireEvent.mouseDown(screen.getByTestId(`annotation-prop-${field}`))
      // The open menu marks the rest of the page aria-hidden.
      fireEvent.click(screen.getByRole('option', { name: label, hidden: true }))
    }
    const chooseMode = (label: string): void => choose('fillMode', label)

    it('a Desktop gradient opens as Linear, offers no single colour, and closing without an edit leaves it byte-identical', () => {
      openFixtureGradient()
      expect(byUuid(GRADIENT_UUID).fields['fillColor']).toBe(GRADIENT)
      expect(shown('fillMode')).toBe('Linear gradient')
      // No colour well that a pick would overwrite the gradient through.
      expect(screen.queryByTestId('annotation-prop-fillColor')).toBeNull()
      expect(
        (screen.getByTestId('annotation-prop-fillStop1Color') as any).value,
      ).toBe('#ff3333')
      fireEvent.click(screen.getByTestId('annotation-properties-close'))
      expect(byUuid(GRADIENT_UUID).fields['fillColor']).toBe(GRADIENT)
      expect(byUuid(GRADIENT_UUID).text['fillColor']).toBe(GRADIENT)
      expect(undos()).toHaveLength(0)
    })

    it('editing a stop writes lingrad text, one undo entry, and undo restores it', () => {
      openFixtureGradient()
      pickColor('fillStop0Color', '#00ff00')
      const written = byUuid(GRADIENT_UUID).fields['fillColor']
      expect(written).toBe('lingrad(0,0;1,0;0,-16711936;1,-52429)')
      expect(String(written)).not.toMatch(/[|=]/)
      expect(undos()).toHaveLength(1)
      expect(lastUndo()).toBe('Modify Annotation')
      enter('fillStop1Position', '60')
      expect(byUuid(GRADIENT_UUID).fields['fillColor']).toBe(
        'lingrad(0,0;1,0;0,-16711936;0.6,-52429)',
      )
      expect(undos()).toHaveLength(2)
      undo()
      expect(byUuid(GRADIENT_UUID).fields['fillColor']).toBe(written)
    })

    it('None removes fillColor; Colour writes an ARGB int; each is one undo entry', () => {
      openFixtureGradient()
      chooseMode('Colour')
      // The colour is the gradient's first stop.
      expect(byUuid(GRADIENT_UUID).fields['fillColor']).toBe(-1)
      expect(undos()).toHaveLength(1)
      pickColor('fillColor', '#0000ff')
      expect(byUuid(GRADIENT_UUID).fields['fillColor']).toBe(
        hexToColor('#0000ff'),
      )
      chooseMode('None')
      expect(byUuid(GRADIENT_UUID).fields['fillColor']).toBeUndefined()
      expect(undos()).toHaveLength(3)
    })

    it('Linear from a colour makes a two-stop gradient; Radial keeps the stops', () => {
      render(<AnnotationPropertiesPanel networkId={NET} />)
      createShape()
      expect(shown('fillMode')).toBe('Colour')
      chooseMode('Linear gradient')
      expect(only().fields['fillColor']).toBe('lingrad(0,0;1,0;0,-65536;1,-1)')
      chooseMode('Radial gradient')
      expect(only().fields['fillColor']).toBe(
        'radgrad(0.5,0.5;0.5,0.5;0.5;0,-65536;1,-1)',
      )
      pickColor('fillStop1Color', '#00ff00')
      expect(only().fields['fillColor']).toBe(
        'radgrad(0.5,0.5;0.5,0.5;0.5;0,-65536;1,-16711936)',
      )
      chooseMode('None')
      expect(only().fields['fillColor']).toBeUndefined()
      expect(shown('fillMode')).toBe('None')
      chooseMode('Colour')
      expect(only().fields['fillColor']).toBe(hexToColor('#c0c0c0'))
    })

    it('adds and removes stops; positions stay strictly increasing', () => {
      openFixtureGradient()
      fireEvent.click(screen.getByTestId('annotation-prop-fillStopAdd'))
      expect(byUuid(GRADIENT_UUID).fields['fillColor']).toBe(
        'lingrad(0,0;1,0;0,-1;0.5,-52429;1,-52429)',
      )
      enter('fillStop2Position', '0')
      expect(byUuid(GRADIENT_UUID).fields['fillColor']).toBe(
        'lingrad(0,0;1,0;0,-1;0.001,-52429;0.5,-52429)',
      )
      fireEvent.click(screen.getByTestId('annotation-prop-fillStop1Remove'))
      expect(byUuid(GRADIENT_UUID).fields['fillColor']).toBe(
        'lingrad(0,0;1,0;0,-1;0.5,-52429)',
      )
      // Two stops is the floor.
      expect(screen.queryByTestId('annotation-prop-fillStop1Remove')).toBeNull()
    })

    it('a direction rewrites the linear end points', () => {
      openFixtureGradient()
      expect(shown('fillDirection')).toBe('Left to right')
      choose('fillDirection', 'Top to bottom')
      expect(byUuid(GRADIENT_UUID).fields['fillColor']).toBe(
        'lingrad(0,0;0,1;0,-1;1,-52429)',
      )
    })

    describe('pre-3.8 fillType=LinearGradient', () => {
      const LEGACY_UUID = '11111111-2222-4333-8444-555555555555'
      const LEGACY = [
        [
          `uuid=${LEGACY_UUID}`,
          'type=org.cytoscape.view.presentation.annotations.ShapeAnnotation',
          'canvas=foreground',
          'name=Old',
          'x=0',
          'y=0',
          'z=0',
          'width=100',
          'height=50',
          'shapeType=RECTANGLE',
          'fillType=LinearGradient',
          'orientation=vertical',
          'color1=-65536',
          'position1=0.0',
          'color2=-16776961',
          'position2=1.0',
          'fillColor=-16711936',
        ].join('|'),
      ]
      const LEGACY_KEYS = [
        'fillType',
        'orientation',
        'color1',
        'position1',
        'color2',
        'position2',
      ]

      it('shows as Linear and opening it writes nothing', () => {
        openOn(LEGACY, LEGACY_UUID)
        expect(shown('fillMode')).toBe('Linear gradient')
        expect(shown('fillDirection')).toBe('Top to bottom')
        fireEvent.click(screen.getByTestId('annotation-properties-close'))
        expect(byUuid(LEGACY_UUID).fields['fillType']).toBe('LinearGradient')
        expect(undos()).toHaveLength(0)
      })

      it.each([
        [
          'a colour pick',
          () => {
            chooseMode('Colour')
            pickColor('fillColor', '#00ff00')
          },
          hexToColor('#00ff00'),
          2,
        ],
        [
          'a stop edit',
          () => pickColor('fillStop0Color', '#00ff00'),
          'lingrad(0,0;0,1;0,-16711936;1,-16776961)',
          1,
        ],
        [
          'a name edit',
          () => {
            const name = screen.getByTestId('annotation-prop-name')
            fireEvent.change(name, { target: { value: 'New' } })
            fireEvent.blur(name)
          },
          'lingrad(0,0;0,1;0,-65536;1,-16776961)',
          1,
        ],
      ])(
        '%s converts to lingrad and drops fillType, color*, position*',
        (_label, edit, fill, entries) => {
          openOn(LEGACY, LEGACY_UUID)
          edit()
          const fields = byUuid(LEGACY_UUID).fields
          expect(fields['fillColor']).toBe(fill)
          for (const key of LEGACY_KEYS) expect(fields[key]).toBeUndefined()
          expect(undos()).toHaveLength(entries)
        },
      )
    })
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

  describe('several selected', () => {
    const SHAPE_B = shape({
      uuid: UUID_B,
      name: 'B',
      z: '1',
      shapeType: 'ELLIPSE',
      fillColor: '-16776961',
      edgeThickness: '2.0',
    })
    const SHAPE_A = shape({ fillColor: '-65536', edgeThickness: '2.0' })
    const BOUNDED = pipe({
      type: `${CLASS}.BoundedTextAnnotation`,
      uuid: UUID_C,
      canvas: 'foreground',
      name: 'Label',
      x: '5.0',
      y: '6.0',
      z: '2',
      width: '40.0',
      height: '20.0',
      shapeType: 'RECTANGLE',
      edgeThickness: '2.0',
      text: 'Label',
    })
    const byUuid = (uuid: string) =>
      useAnnotationStore
        .getState()
        .get(NET)
        .find((a) => a.uuid === uuid)!
    const undos = () =>
      useUndoStore.getState().undoRedoStacks[NET]?.undoStack ?? []
    const openOn = (raw: readonly string[], uuids: string[]): void => {
      act(() => {
        useWorkspaceStore.getState().setCurrentNetworkId(NET)
        useAnnotationStore.getState().load(NET, [...raw])
        useAnnotationStore.getState().setSelected(NET, uuids)
        useAnnotationStore.getState().setPropertiesOpen(true)
      })
      render(<AnnotationPropertiesPanel networkId={NET} />)
    }
    const field = (name: string) =>
      screen.queryByTestId(`annotation-prop-${name}`)
    const choose = (name: string, label: string): void => {
      fireEvent.mouseDown(screen.getByTestId(`annotation-prop-${name}`))
      fireEvent.click(screen.getByRole('option', { name: label, hidden: true }))
    }

    it('shows only shared fields: no name, text, width or height', () => {
      openOn([SHAPE_A, SHAPE_B, BOUNDED], [UUID_A, UUID_B, UUID_C])
      const panel = screen.getByTestId(ANNOTATION_PROPERTIES_TESTID)
      expect(panel.textContent).toContain('3 Annotations')
      for (const hidden of ['name', 'text', 'width', 'height', 'fontFamily']) {
        expect(field(hidden)).toBeNull()
      }
      // Shape, border and rotation are shared by Shape and Bounded Text.
      expect(field('shapeType')).not.toBeNull()
      expect(field('edgeThickness')).not.toBeNull()
      expect(field('rotation')).not.toBeNull()
    })

    it('a differing value shows mixed; an untouched mixed field writes nothing', () => {
      openOn([SHAPE_A, SHAPE_B], [UUID_A, UUID_B])
      expect(field('shapeType')!.textContent).toBe('mixed')
      expect(field('fillMode')!.textContent).toBe('mixed')
      // No colour well while the fills differ.
      expect(field('fillColor')).toBeNull()
      // A shared value shows as it is.
      expect((field('edgeThickness') as HTMLInputElement).value).toBe('2')
      const opacity = field('fillOpacity') as HTMLInputElement
      fireEvent.focus(opacity)
      fireEvent.blur(opacity)
      fireEvent.keyDown(opacity, { key: 'Enter' })
      fireEvent.click(screen.getByTestId('annotation-properties-close'))
      expect(undos()).toHaveLength(0)
    })

    it('a commit writes every selected annotation as one undo entry; undo restores all', () => {
      openOn([SHAPE_A, SHAPE_B], [UUID_A, UUID_B])
      enter('edgeThickness', '5')
      expect(byUuid(UUID_A).fields['edgeThickness']).toBe(5)
      expect(byUuid(UUID_B).fields['edgeThickness']).toBe(5)
      expect(undos()).toHaveLength(1)
      expect(lastUndo()).toBe('Modify Annotation')
      choose('fillMode', 'Colour')
      expect(byUuid(UUID_A).fields['fillColor']).toBe(hexToColor('#c0c0c0'))
      expect(byUuid(UUID_B).fields['fillColor']).toBe(hexToColor('#c0c0c0'))
      // The fills now agree, so the colour well shows.
      pickColor('fillColor', '#00ff00')
      expect(byUuid(UUID_A).fields['fillColor']).toBe(hexToColor('#00ff00'))
      expect(byUuid(UUID_B).fields['fillColor']).toBe(hexToColor('#00ff00'))
      // The shape types stay as they were.
      expect(byUuid(UUID_B).fields['shapeType']).toBe('ELLIPSE')
      expect(undos()).toHaveLength(3)
      undo()
      undo()
      expect(byUuid(UUID_A).fields['fillColor']).toBe(-65536)
      expect(byUuid(UUID_B).fields['fillColor']).toBe(-16776961)
    })

    it('skips a selected group', () => {
      const GROUP = pipe({
        type: `${CLASS}.GroupAnnotation`,
        uuid: UUID_C,
        canvas: 'foreground',
        name: 'Group 1',
        x: '0.0',
        y: '0.0',
        z: '2',
        memberUUIDs: `${UUID_A},${UUID_B}`,
      })
      openOn([SHAPE_A, SHAPE_B, GROUP], [UUID_A, UUID_B, UUID_C])
      const panel = screen.getByTestId(ANNOTATION_PROPERTIES_TESTID)
      expect(panel.textContent).toContain('2 Shape Annotations')
      expect(panel.getAttribute('data-annotations')).toBe(`${UUID_A},${UUID_B}`)
      enter('edgeThickness', '3')
      expect(byUuid(UUID_C).fields['edgeThickness']).toBeUndefined()
      expect(byUuid(UUID_A).fields['edgeThickness']).toBe(3)
    })

    it('one shape plus a group opens the single form for the shape', () => {
      const GROUP = pipe({
        type: `${CLASS}.GroupAnnotation`,
        uuid: UUID_C,
        canvas: 'foreground',
        name: 'Group 1',
        x: '0.0',
        y: '0.0',
        z: '2',
        memberUUIDs: UUID_B,
      })
      openOn([SHAPE_A, SHAPE_B, GROUP], [UUID_A, UUID_C])
      const panel = screen.getByTestId(ANNOTATION_PROPERTIES_TESTID)
      expect(panel.textContent).toContain('Shape Annotation')
      expect(panel.textContent).not.toContain('Annotations')
      expect(panel.getAttribute('data-annotation')).toBe(UUID_A)
      for (const shown of ['name', 'width', 'height']) {
        expect(field(shown)).not.toBeNull()
      }
    })

    it('an arrow and a shape share nothing', () => {
      openOn([SHAPE_A, arrowString()], [UUID_A, UUID_B])
      expect(
        screen.getByTestId('annotation-properties-none-shared'),
      ).toBeTruthy()
    })
  })
})

describe('AddAnnotationButton', () => {
  beforeEach(() => {
    act(() => {
      useAnnotationStore.setState({ creating: undefined })
    })
  })

  it("shows each type's icon next to its label", () => {
    render(<AddAnnotationButton />)
    fireEvent.click(screen.getByTestId('add-annotation-button'))
    const icons = {
      Text: 'TextFieldsIcon',
      BoundedText: 'NotesIcon',
      Shape: 'CropSquareIcon',
      Image: 'ImageIcon',
      Arrow: 'ArrowRightAltIcon',
    }
    for (const [type, icon] of Object.entries(icons)) {
      const item = screen.getByTestId(`add-annotation-${type}`)
      expect(within(item).getByTestId(icon)).toBeTruthy()
    }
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
