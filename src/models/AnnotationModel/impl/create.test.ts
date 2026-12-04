// @vitest-environment node
/**
 * New annotations: what the toolbar and the canvas context menu write.
 * Each must read back as Desktop reads it and survive a CX2 export/import.
 */
import { describe, expect, it } from 'vitest'

import { exportCyNetworkToCx2 } from '../../CxModel/impl/exporter'
import { getNetworkProperties } from '../../CxModel/impl/networkProperties'
import { validateCX2 } from '../../CxModel/impl/validator'
import type { CyNetwork } from '../../CyNetworkModel'
import NetworkFn from '../../NetworkModel'
import { createNetworkSummary } from '../../NetworkSummaryModel/impl/networkSummaryImpl'
import { createTable } from '../../TableModel/impl/inMemoryTable'
import { ValueTypeName } from '../../TableModel/ValueTypeName'
import { createViewModel } from '../../ViewModel/impl/viewModelImpl'
import VisualStyleFn from '../../VisualStyleModel'
import type { Annotation } from '../Annotation'
import {
  ANNOTATION_TYPE_LABELS,
  colorToHex,
  CREATABLE_TYPES,
  DEFAULT_STYLES,
  hexToColor,
  type NewAnnotation,
  newAnnotationInput,
  styleOf,
} from './create'
import { addAnnotation, getAnnotation } from './crud'
import { readAnnotations } from './parse'
import { serializeAnnotations } from './serialize'
import { CLASS, shape, UUID_A } from './testFixtures'

const base = readAnnotations([shape({ name: 'Shape 1' })]).annotations

const specs: Record<string, NewAnnotation> = {
  Shape: { type: 'Shape', x: 10, y: 20 },
  Text: { type: 'Text', x: 10, y: 20 },
  BoundedText: { type: 'BoundedText', x: 10, y: 20 },
  Image: {
    type: 'Image',
    x: 100,
    y: 100,
    url: 'https://example.org/logo.png',
    width: 120,
    height: 60,
  },
  Arrow: {
    type: 'Arrow',
    source: UUID_A,
    target: { kind: 'point', x: 500, y: 400 },
    x: 300,
    y: 400,
  },
}

/** Adds `spec` to `list` and returns the list and the new annotation. */
const create = (
  spec: NewAnnotation,
  list: readonly Annotation[] = base,
): { list: readonly Annotation[]; added: Annotation } => {
  const result = addAnnotation(list, newAnnotationInput(list, spec))
  expect(result.diagnostics).toEqual([])
  expect(result.ok).toBe(true)
  const added = getAnnotation(result.annotations, result.value as string)
  if (added === undefined) throw new Error('not added')
  return { list: result.annotations, added }
}

describe('newAnnotationInput', () => {
  it('offers the five types Desktop creates, in its toolbar order', () => {
    expect(CREATABLE_TYPES).toEqual([
      'Text',
      'BoundedText',
      'Shape',
      'Image',
      'Arrow',
    ])
    expect(ANNOTATION_TYPE_LABELS.BoundedText).toBe('Bounded Text')
  })

  it.each(Object.entries(specs))(
    '%s: writes a string Desktop reads back with no error',
    (type, spec) => {
      const { list, added } = create(spec)
      expect(added.type).toBe(type)
      expect(added.className).toBe(`${CLASS}.${type}Annotation`)
      expect(added.canvas).toBe('foreground')
      expect(added.raw).not.toMatch(/\|\||=\||\|$/)
      const reread = readAnnotations(serializeAnnotations(list))
      expect(
        reread.diagnostics
          .filter((d) => d.severity === 'error')
          .map((d) => d.message),
      ).toEqual([])
      expect(serializeAnnotations(reread.annotations)).toEqual(
        serializeAnnotations(list),
      )
      const again = getAnnotation(reread.annotations, added.uuid)
      expect(again?.fields).toEqual(added.fields)
    },
  )

  it('places Shape, Text and Bounded Text by their top-left corner', () => {
    for (const type of ['Shape', 'Text', 'BoundedText'] as const) {
      const { added } = create({ type, x: 10, y: 20 })
      expect(added.fields['x']).toBe(10)
      expect(added.fields['y']).toBe(20)
    }
  })

  it('takes a drawn size for Shape and Bounded Text, else the default', () => {
    for (const type of ['Shape', 'BoundedText'] as const) {
      const drawn = create({ type, x: 0, y: 0, width: 120, height: 80 })
      expect(drawn.added.fields).toMatchObject({ width: 120, height: 80 })
      const flat = create({ type, x: 0, y: 0, width: 120, height: 0 })
      expect(flat.added.fields['width']).toBe(100)
      expect(flat.added.fields['height']).toBe(type === 'Shape' ? 100 : 40)
    }
    const text = create({ type: 'Text', x: 0, y: 0, width: 120, height: 80 })
    expect(text.added.fields['width']).toBeUndefined()
  })

  it('centres an image on the point at the size given', () => {
    const { added } = create(specs.Image)
    expect(added.fields).toMatchObject({
      URL: 'https://example.org/logo.png',
      x: 40,
      y: 70,
      width: 120,
      height: 60,
    })
  })

  it('writes exactly one arrow target key per target kind', () => {
    const point = create(specs.Arrow).added
    expect(point.fields['targetPoint']).toBe('500,400')
    expect(point.fields['sourceAnnotation']).toBe(UUID_A)

    const node = create({
      ...(specs.Arrow as Extract<NewAnnotation, { type: 'Arrow' }>),
      target: { kind: 'node', nodeId: 'n1', x: 7.5, y: -3 },
    }).added
    expect(node.fields['targetNode']).toBe('7.5,-3')
    expect(node.fields['targetPoint']).toBeUndefined()

    const withText = create(specs.Text)
    const toAnnotation = create(
      {
        ...(specs.Arrow as Extract<NewAnnotation, { type: 'Arrow' }>),
        target: { kind: 'annotation', uuid: withText.added.uuid },
      },
      withText.list,
    ).added
    expect(toAnnotation.fields['targetAnnotation']).toBe(withText.added.uuid)
    expect(toAnnotation.fields['targetPoint']).toBeUndefined()
    expect(toAnnotation.fields['targetNode']).toBeUndefined()
  })

  it('gives a new arrow an open head at the target, as Desktop', () => {
    const { added } = create(specs.Arrow)
    expect(added.fields).toMatchObject({
      sourceType: 5,
      targetType: 4,
      lineColor: -16777216,
    })
  })

  it('names a new annotation "<Type> N" past the highest N, text by its first line', () => {
    expect(create(specs.Shape).added.fields['name']).toBe('Shape 2')
    expect(create(specs.Arrow).added.fields['name']).toBe('Arrow 1')
    expect(create(specs.Image).added.fields['name']).toBe('Image 1')
    expect(create(specs.Text).added.fields['name']).toBe('Text')
  })

  it('inherits the last-used style and ignores keys that are not style', () => {
    const style = {
      ...DEFAULT_STYLES.Shape,
      shapeType: 'ELLIPSE',
      fillColor: -65536,
      x: 999,
      name: 'stolen',
      width: 7,
    }
    const { added } = create({ type: 'Shape', x: 10, y: 20, style })
    expect(added.fields).toMatchObject({
      shapeType: 'ELLIPSE',
      fillColor: -65536,
      x: 10,
      name: 'Shape 2',
      width: 100,
    })
  })

  it('writes a whole font size: Desktop reads it as an int', () => {
    const { added } = create({
      type: 'Text',
      x: 0,
      y: 0,
      style: { ...DEFAULT_STYLES.Text, fontSize: 13.6 },
    })
    expect(added.text['fontSize']).toBe('14')
  })
})

describe('styleOf', () => {
  it('keeps the style fields of an annotation and nothing else', () => {
    const { added } = create({
      type: 'BoundedText',
      x: 1,
      y: 2,
      style: { ...DEFAULT_STYLES.BoundedText, fillColor: -256 },
    })
    const style = styleOf(added)
    expect(style).toMatchObject({ fillColor: -256, fontFamily: 'Arial' })
    expect(Object.keys(style)).not.toContain('x')
    expect(Object.keys(style)).not.toContain('text')
    expect(Object.keys(style)).not.toContain('name')
  })
})

describe('colors', () => {
  it('converts between hex and Desktop signed ARGB ints', () => {
    expect(hexToColor('#000000')).toBe(-16777216)
    expect(hexToColor('#ff0000')).toBe(-65536)
    expect(hexToColor('#ffffff', 0)).toBe(0xffffff)
    expect(colorToHex(-16777216)).toEqual({ hex: '#000000', alpha: 255 })
    expect(colorToHex(-3380)).toEqual({ hex: '#fff2cc', alpha: 255 })
    expect(colorToHex('#00FF00')).toEqual({ hex: '#00ff00', alpha: 255 })
    expect(colorToHex(undefined)).toBeUndefined()
    expect(colorToHex('lingrad(0,0;1,1;0,-1)')).toBeUndefined()
  })
})

describe('CX2 round trip of created annotations', () => {
  it('exports, validates and imports every created type byte-identical', () => {
    let list: readonly Annotation[] = base
    for (const spec of Object.values(specs)) {
      list = create(spec, list).list
    }
    const strings = serializeAnnotations(list)
    const networkId = 'created-annotations'
    const network = NetworkFn.createNetwork(networkId)
    const cyNetwork: CyNetwork = {
      network,
      nodeTable: createTable(`${networkId}-nodes`),
      edgeTable: createTable(`${networkId}-edges`),
      visualStyle: VisualStyleFn.createVisualStyle(),
      networkViews: [createViewModel(network)],
      networkAttributes: { id: networkId, attributes: {} },
      undoRedoStack: { undoStack: [], redoStack: [] },
    }
    const summary = createNetworkSummary({
      networkId,
      name: 'created',
      properties: [
        {
          predicateString: '__Annotations',
          value: strings,
          dataType: ValueTypeName.ListString,
          subNetworkId: null,
        },
      ],
    })
    const cx2 = exportCyNetworkToCx2(cyNetwork, summary)
    expect(validateCX2(cx2).isValid).toBe(true)
    const imported = getNetworkProperties(cx2).find(
      (p) => p.predicateString === '__Annotations',
    )
    expect(imported?.dataType).toBe(ValueTypeName.ListString)
    expect(imported?.value).toEqual(strings)
    const reread = readAnnotations(imported?.value)
    expect(reread.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(reread.annotations.map((a) => a.type)).toEqual([
      'Shape',
      'Shape',
      'Text',
      'BoundedText',
      'Image',
      'Arrow',
    ])
  })
})
