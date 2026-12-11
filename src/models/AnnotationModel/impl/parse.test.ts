// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { AnnotationType } from '../Annotation'
import { readAnnotations } from './parse'
import { serializeAnnotations } from './serialize'
import {
  annotationFixtures,
  annotationsOf,
  arrow,
  CLASS,
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from './testFixtures'

/** `[code, severity]` of each diagnostic, sorted. */
const found = (strings: unknown[]): string[] =>
  readAnnotations(strings)
    .diagnostics.map((d) => `${d.code} ${d.severity}`)
    .sort()

describe('readAnnotations: read checks (cx2 requirements §13)', () => {
  it('passes a Desktop shape and an arrow to it', () => {
    expect(found([shape(), arrow()])).toEqual([])
  })

  it("AS4: a token without one '=' warns and is dropped", () => {
    const data = shape({ URL: 'data:image/png;base64,AA==' })
    expect(found([data])).toEqual(['AS4 warning'])
    expect(readAnnotations([data]).annotations[0].fields).not.toHaveProperty(
      'URL',
    )
    expect(found([`${shape()}|broken`])).toEqual(['AS4 warning'])
  })

  it('AS4: a repeated key warns and the last value wins', () => {
    expect(found([`${shape()}|x=1.0`])).toEqual(['AS4 warning'])
    expect(readAnnotations([`${shape()}|x=1.0`]).annotations[0].fields.x).toBe(
      1,
    )
  })

  it('AS4: empty tokens are skipped', () => {
    expect(found([`${shape()}|`])).toEqual([])
  })

  it('AF1: each missing uuid, canvas, name, x, y or z warns', () => {
    for (const field of ['uuid', 'canvas', 'name', 'x', 'y', 'z']) {
      expect(found([shape({ [field]: undefined })]), field).toEqual([
        'AF1 warning',
      ])
    }
  })

  it('AF1: a missing type warns once and skips the type checks', () => {
    expect(
      found([shape({ type: undefined, uuid: undefined, width: undefined })]),
    ).toEqual(['AF1 warning'])
  })

  it('AF4, AF6, AF8, AF9: per-type required fields warn', () => {
    expect(found([shape({ height: undefined })])).toEqual(['AF4 warning'])
    expect(found([shape({ type: 'SHAPE', width: undefined })])).toEqual([
      'AF4 warning',
    ])
    expect(found([shape({ shapeType: 'Custom' })])).toEqual(['AF4 warning'])
    const text = shape({
      type: `${CLASS}.TextAnnotation`,
      width: undefined,
      height: undefined,
      shapeType: undefined,
    })
    expect(found([text])).toEqual(['AF6 warning'])
    const bounded = shape({ type: `${CLASS}.BoundedTextAnnotation` })
    expect(found([bounded])).toEqual(['AF8 warning'])
    const image = shape({
      type: `${CLASS}.ImageAnnotation`,
      shapeType: undefined,
    })
    expect(found([image])).toEqual(['AF9 warning'])
  })

  it('AF2: a canvas outside foreground and background warns and reads as foreground', () => {
    const odd = shape({ canvas: 'Foreground' })
    expect(found([odd])).toEqual(['AF2 warning'])
    expect(readAnnotations([odd]).annotations[0].canvas).toBe('foreground')
    const none = readAnnotations([shape({ canvas: undefined })])
    expect(none.annotations[0].canvas).toBe('foreground')
  })

  it('AF3: a numeric field that is not a number warns and stays text', () => {
    expect(found([shape({ x: 'left', width: 'NaN' })])).toEqual([
      'AF3 warning',
      'AF3 warning',
    ])
    expect(found([shape({ y: '1.0E-4', height: '-3' })])).toEqual([])
    const read = readAnnotations([shape({ x: 'left' })]).annotations[0]
    expect(read.fields.x).toBe('left')
    expect(read.fields.y).toBe(650.5)
  })

  it('AF3: an unknown type gets the baseline numbers only', () => {
    expect(found([shape({ type: 'org.example.Plugin', width: 'w' })])).toEqual(
      [],
    )
    expect(found([shape({ type: 'org.example.Plugin', x: '?' })])).toEqual([
      'AF3 warning',
    ])
  })

  it('AF19: a z that is not an integer is an error', () => {
    expect(found([shape({ z: '1.0' })])).toEqual(['AF19 error'])
  })

  it('AF12: an arrow with no target or two targets warns', () => {
    expect(found([shape(), arrow({ targetPoint: undefined })])).toEqual([
      'AF12 warning',
    ])
    const both = arrow({ targetPoint: undefined, targetNode: '1.0,2.0' })
    expect(found([shape(), `${both}|targetAnnotation=${UUID_A}`])).toEqual([
      'AF12 warning',
    ])
  })

  it('AF13: a missing, dangling or self source is an error', () => {
    expect(found([shape(), arrow({ sourceAnnotation: undefined })])).toEqual([
      'AF13 error',
    ])
    expect(found([arrow()])).toEqual(['AF13 error'])
    expect(found([shape(), arrow({ sourceAnnotation: UUID_B })])).toEqual([
      'AF13 error',
    ])
    expect(
      found([arrow({ sourceAnnotation: UUID_A.toUpperCase() }), shape()]),
    ).toEqual([])
  })

  it('AF14: a targetAnnotation that names no annotation warns', () => {
    const to = (target: string): string =>
      arrow({ targetPoint: undefined, targetAnnotation: target })
    expect(found([shape(), to(UUID_C)])).toEqual(['AF14 warning'])
    expect(found([shape(), to(UUID_B)])).toEqual(['AF14 warning'])
    expect(found([shape(), to(UUID_A.toUpperCase())])).toEqual([])
    expect(found([shape(), `${arrow()}|targetAnnotation=nowhere`])).toEqual([
      'AF12 warning',
    ])
  })

  it('AW3: a uuid or a read targetAnnotation that is not a UUID is an error', () => {
    expect(found([shape({ uuid: 'annotation-1' })])).toEqual(['AW3 error'])
    const bad = arrow({ targetPoint: undefined, targetAnnotation: 'nowhere' })
    expect(found([shape(), bad])).toEqual(['AW3 error'])
    expect(
      found([shape({ uuid: 'c232ab00-9414-11ec-b3c8-9f6bdeced846' })]),
    ).toEqual([])
  })

  it('AW15: two annotations with one uuid warn', () => {
    expect(found([shape(), shape({ name: 'copy' })])).toEqual(['AW15 warning'])
  })

  it('reads a single string as a one-element list and skips non-strings', () => {
    expect(readAnnotations(shape()).annotations).toHaveLength(1)
    expect(readAnnotations([5, shape()]).annotations).toHaveLength(1)
    expect(readAnnotations(undefined).annotations).toEqual([])
  })
})

describe('readAnnotations: classification and fields', () => {
  it('classifies the six types by class name and legacy name, and Unknown otherwise (AT1)', () => {
    const types = [
      'ShapeAnnotation',
      'TextAnnotation',
      'BoundedTextAnnotation',
      'ImageAnnotation',
      'ArrowAnnotation',
      'GroupAnnotation',
    ].map(
      (name) =>
        readAnnotations([shape({ type: `${CLASS}.${name}` })]).annotations[0]
          .type,
    )
    expect(types).toEqual([
      AnnotationType.Shape,
      AnnotationType.Text,
      AnnotationType.BoundedText,
      AnnotationType.Image,
      AnnotationType.Arrow,
      AnnotationType.Group,
    ])
    expect(
      readAnnotations([shape({ type: 'BOUNDEDTEXT' })]).annotations[0].type,
    ).toBe(AnnotationType.BoundedText)
    const plugin = readAnnotations([shape({ type: 'org.example.Plugin' })])
      .annotations[0]
    expect(plugin.type).toBe(AnnotationType.Unknown)
    expect(plugin.fields.width).toBe('285.3')
  })

  it('promotes uuid, type and canvas out of fields and coerces numbers', () => {
    const a = readAnnotations([shape({ fillColor: '-3467235' })]).annotations[0]
    expect(a.uuid).toBe(UUID_A)
    expect(a.className).toBe(`${CLASS}.ShapeAnnotation`)
    expect(a.fields).not.toHaveProperty('uuid')
    expect(a.fields).not.toHaveProperty('type')
    expect(a.fields).not.toHaveProperty('canvas')
    expect(a.fields.fillColor).toBe(-3467235)
    expect(a.fields.shapeType).toBe('RECTANGLE')
  })

  it('gives a string without uuid a generated one', () => {
    const a = readAnnotations([shape({ uuid: undefined })]).annotations[0]
    expect(a.uuid).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('writes the generated uuid into the string, other fields unchanged', () => {
    const value = shape({ uuid: undefined })
    const a = readAnnotations([value]).annotations[0]
    expect(a.raw).toBe(`uuid=${a.uuid}|${value}`)
    const again = readAnnotations(serializeAnnotations([a])).annotations[0]
    expect(again.uuid).toBe(a.uuid)
    expect(again.raw).toBe(a.raw)
    expect(again.text).toEqual(a.text)
  })
})

describe('fixtures', () => {
  const fixtures = annotationFixtures()

  it('has the eight trimmed fixtures', () => {
    expect(fixtures.map((f) => f.name)).toHaveLength(8)
  })

  it.each(fixtures.map((f) => [f.name, f.cx2] as const))(
    '%s: reads, classifies and writes back byte-identical',
    (_, cx2) => {
      const value = annotationsOf(cx2) as string[]
      const { annotations, diagnostics } = readAnnotations(value)
      expect(annotations).toHaveLength(value.length)
      expect(
        diagnostics.filter((d) => d.severity === 'error').map((d) => d.message),
      ).toEqual([])
      expect(serializeAnnotations(annotations)).toEqual(value)
    },
  )

  it('covers all six types across the fixtures', () => {
    const types = new Set(
      fixtures.flatMap(({ cx2 }) =>
        readAnnotations(annotationsOf(cx2)).annotations.map((a) => a.type),
      ),
    )
    expect([...types].sort()).toEqual(
      ['Arrow', 'BoundedText', 'Group', 'Image', 'Shape', 'Text'].sort(),
    )
  })
})
