import type {
  Annotation,
  AnnotationCanvas,
  AnnotationValue,
} from '../Annotation'
import { classify, FIELD_ORDER, INTEGER, NUMBER } from './schema'

/**
 * The text a field is written as: its original text while the value is
 * unchanged and that text is a valid number (an integer for `z`), so `300.0`
 * stays `300.0` but an empty, hex or non-integer original is replaced.
 */
const fieldText = (
  key: string,
  value: AnnotationValue,
  original: string | undefined,
): string => {
  if (typeof value === 'string') {
    return value
  }
  const valid = key === 'z' ? INTEGER : NUMBER
  if (
    original !== undefined &&
    valid.test(original) &&
    Number(original) === value
  ) {
    return original
  }
  return String(value)
}

const own = (object: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(object, key)

/**
 * Builds an annotation and its string in canonical order (AS5): `uuid`,
 * `type`, `canvas`, the baseline fields, the type's fields, then every other
 * field in the order given.
 */
export const buildAnnotation = (
  uuid: string,
  className: string,
  canvas: AnnotationCanvas,
  fields: Readonly<Record<string, AnnotationValue>>,
  original: Readonly<Record<string, string>>,
): Annotation => {
  const type = classify(className)
  const order = [
    'name',
    'x',
    'y',
    'z',
    'rotation',
    ...FIELD_ORDER[type],
    ...Object.keys(fields),
  ]
  const text: Record<string, string> = {}
  const tokens = [`uuid=${uuid}`]
  if (className !== '') {
    tokens.push(`type=${className}`)
  }
  tokens.push(`canvas=${canvas}`)
  for (const key of order) {
    if (own(text, key) || !own(fields, key)) {
      continue
    }
    text[key] = fieldText(
      key,
      fields[key],
      own(original, key) ? original[key] : undefined,
    )
    tokens.push(`${key}=${text[key]}`)
  }
  return {
    raw: tokens.join('|'),
    uuid,
    className,
    type,
    canvas,
    fields: { ...fields },
    text,
  }
}

/** The `__Annotations` value for a list: each annotation's string, in list order. */
export const serializeAnnotations = (
  annotations: readonly Annotation[],
): string[] => annotations.map((annotation) => annotation.raw)
