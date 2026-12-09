// Reads the `__Annotations` value into typed annotations and reports what
// cx2 `validate` reports (requirements §13). Ported from cx2
// `src/aspects/annotations/checkAnnotations.ts`: cx2 does not export it.
//
// Desktop's reader is `CyAnnotator.createArgMap` (cytoscape-impl
// `ding-impl`): it splits on `|`, then on `=`, and drops a token that does
// not give exactly two parts. A parsed annotation keeps its string as `raw`,
// so a list read and written unedited is byte-identical, except that a string
// with no uuid gains the generated `uuid=` token in front.

import { v4 as uuidv4 } from 'uuid'

import {
  type Annotation,
  type AnnotationCanvas,
  AnnotationType,
  type AnnotationValue,
} from '../Annotation'
import {
  type AnnotationCode,
  type AnnotationDiagnostic,
  AnnotationReadCode,
} from '../AnnotationDiagnostic'
import {
  ARROW_TARGETS,
  BASELINE_FIELDS,
  BASELINE_NUMBERS,
  classify,
  COERCED_NUMBERS,
  INTEGER,
  NUMBER,
  REQUIRED_FIELDS,
  TYPE_NUMBERS,
  UUID,
} from './schema'

const REQUIRED_CODE: Partial<Record<AnnotationType, AnnotationCode>> = {
  Shape: AnnotationReadCode.MissingShapeField,
  Text: AnnotationReadCode.MissingTextField,
  BoundedText: AnnotationReadCode.MissingBoundedTextField,
  Image: AnnotationReadCode.MissingImageField,
}

export interface ReadAnnotations {
  readonly annotations: Annotation[]
  readonly diagnostics: AnnotationDiagnostic[]
}

/**
 * Splits one string into its fields, in the order read. A token that is not
 * one `key=value` pair is dropped and reported, as is a repeated key (the
 * last value wins). Empty tokens are skipped, as Desktop's `split` does.
 */
export const splitAnnotation = (
  raw: string,
  report: (code: AnnotationCode, message: string) => void = () => {},
): Map<string, string> => {
  const fields = new Map<string, string>()
  for (const token of raw.split('|')) {
    if (token === '') {
      continue
    }
    const equals = token.indexOf('=')
    if (equals <= 0 || token.indexOf('=', equals + 1) !== -1) {
      report(
        AnnotationReadCode.TokenMalformed,
        `token "${token}" is not one key=value pair; Desktop drops it`,
      )
      continue
    }
    const key = token.slice(0, equals)
    if (fields.has(key)) {
      report(
        AnnotationReadCode.TokenMalformed,
        `key ${key} repeats; Desktop keeps the last value`,
      )
      fields.delete(key)
    }
    fields.set(key, token.slice(equals + 1))
  }
  return fields
}

/** Reads one string. `report` receives each AS4 problem. */
export const parseAnnotation = (
  raw: string,
  report?: (code: AnnotationCode, message: string) => void,
): Annotation => {
  const split = splitAnnotation(raw, report)
  const className = split.get('type') ?? ''
  const type = classify(className)
  const coerced =
    type === AnnotationType.Unknown
      ? new Set([...BASELINE_NUMBERS, 'z'])
      : COERCED_NUMBERS
  const fields: Record<string, AnnotationValue> = {}
  const text: Record<string, string> = {}
  for (const [key, value] of split) {
    if (key === 'uuid' || key === 'type' || key === 'canvas') {
      continue
    }
    text[key] = value
    // `z` is read as a number only when Desktop's `parseInt` accepts it (AF19).
    const valid = key === 'z' ? INTEGER : NUMBER
    fields[key] = coerced.has(key) && valid.test(value) ? Number(value) : value
  }
  const canvas: AnnotationCanvas =
    split.get('canvas') === 'background' ? 'background' : 'foreground'
  // A string with no uuid gets one, written into `raw` too: undo, redo and
  // rollback re-read the serialized list, and a uuid generated on each read
  // would change under every caller that holds it.
  const given = split.get('uuid')
  const uuid = given ?? uuidv4()
  return {
    raw:
      given !== undefined
        ? raw
        : raw === ''
          ? `uuid=${uuid}`
          : `uuid=${uuid}|${raw}`,
    uuid,
    className,
    type,
    canvas,
    fields,
    text,
  }
}

const has = (annotation: Annotation, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(annotation.text, key)

/**
 * Reads an `__Annotations` value: a list of strings, or the single string
 * NDEx sometimes returns. Elements that are not strings are skipped.
 */
export const readAnnotations = (value: unknown): ReadAnnotations => {
  const strings = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? [value]
      : []
  const annotations: Annotation[] = []
  const diagnostics: AnnotationDiagnostic[] = []
  const uuids = new Map<string, number>()
  const present: { annotation: Annotation; index: number }[] = []

  strings.forEach((raw, index) => {
    if (typeof raw !== 'string') {
      return
    }
    const report = (
      code: AnnotationCode,
      message: string,
      severity: 'error' | 'warning' = 'warning',
    ): void => {
      diagnostics.push({
        code,
        severity,
        message: `__Annotations[${index}]: ${message}`,
        index,
      })
    }
    const annotation = parseAnnotation(raw, report)
    annotations.push(annotation)
    present.push({ annotation, index })
    const split = splitAnnotation(raw)

    // AF1, then the type's own fields. Desktop skips a string with no type.
    if (!split.has('type')) {
      report(
        AnnotationReadCode.MissingBaselineField,
        'no type; Desktop skips the annotation',
      )
    } else {
      for (const field of BASELINE_FIELDS.filter((f) => !split.has(f))) {
        report(AnnotationReadCode.MissingBaselineField, `no ${field}`)
      }
      const code = REQUIRED_CODE[annotation.type]
      const custom = split.get('shapeType')?.toUpperCase() === 'CUSTOM'
      const required = [
        ...REQUIRED_FIELDS[annotation.type],
        ...(custom ? ['customShape'] : []),
      ]
      for (const field of required.filter((f) => !split.has(f))) {
        if (code !== undefined) {
          report(code, `no ${field}`)
        }
      }
    }

    const uuid = split.get('uuid')
    if (uuid !== undefined) {
      if (!UUID.test(uuid)) {
        report(
          AnnotationReadCode.MalformedUuid,
          `uuid ${uuid} is not a UUID; Desktop stops loading annotations`,
          'error',
        )
      } else {
        const key = uuid.toLowerCase()
        const first = uuids.get(key)
        if (first === undefined) {
          uuids.set(key, index)
        } else {
          report(
            AnnotationReadCode.DuplicateUuid,
            `uuid ${uuid} is also __Annotations[${first}]`,
          )
        }
      }
    }

    const canvas = split.get('canvas')
    if (
      canvas !== undefined &&
      canvas !== 'foreground' &&
      canvas !== 'background'
    ) {
      report(
        AnnotationReadCode.InvalidCanvas,
        `canvas ${canvas}; Desktop draws it in the foreground`,
      )
    }
    const z = split.get('z')
    if (z !== undefined && !INTEGER.test(z)) {
      report(
        AnnotationReadCode.ZNotInteger,
        `z ${z} is not an integer; Desktop stops loading annotations`,
        'error',
      )
    }
    // AF18: an unknown type gets the baseline number checks only.
    const numbers =
      annotation.type === AnnotationType.Unknown
        ? BASELINE_NUMBERS
        : [...BASELINE_NUMBERS, ...TYPE_NUMBERS]
    for (const name of numbers) {
      const text = split.get(name)
      if (text !== undefined && !NUMBER.test(text)) {
        report(AnnotationReadCode.NotANumber, `${name} ${text} is not a number`)
      }
    }
  })

  for (const { annotation, index } of present) {
    if (annotation.type !== AnnotationType.Arrow) {
      continue
    }
    const report = (
      code: AnnotationCode,
      message: string,
      severity: 'error' | 'warning' = 'warning',
    ): void => {
      diagnostics.push({
        code,
        severity,
        message: `__Annotations[${index}]: ${message}`,
        index,
      })
    }
    const targets = ARROW_TARGETS.filter((key) => has(annotation, key))
    if (targets.length !== 1) {
      report(
        AnnotationReadCode.ArrowTargetCount,
        targets.length === 0
          ? 'arrow has no target'
          : `arrow has ${targets.join(', ')}; Desktop takes the first`,
      )
    }
    const own = annotation.uuid.toLowerCase()
    const source = annotation.text['sourceAnnotation']
    const sourceKey = source?.toLowerCase()
    if (sourceKey === undefined || sourceKey === own || !uuids.has(sourceKey)) {
      report(
        AnnotationReadCode.UnresolvedSource,
        `arrow source ${source ?? '(none)'} names no other annotation; Desktop stops loading arrows`,
        'error',
      )
    }
    const target = annotation.text['targetAnnotation']
    if (target !== undefined && !has(annotation, 'targetPoint')) {
      if (!UUID.test(target)) {
        report(
          AnnotationReadCode.MalformedUuid,
          `arrow target ${target} is not a UUID; Desktop stops loading annotations`,
          'error',
        )
      } else if (
        target.toLowerCase() === own ||
        !uuids.has(target.toLowerCase())
      ) {
        report(
          AnnotationReadCode.UnresolvedTarget,
          `arrow target ${target} names no other annotation; Desktop does not draw the arrow`,
        )
      }
    }
  }

  return { annotations, diagnostics }
}
