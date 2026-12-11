import {
  AnnotationType,
  type AnnotationType as AnnotationTypeName,
  type KnownAnnotationType,
} from '../Annotation'

/** The `__Annotations` network attribute (requirements AS1). */
export const ANNOTATIONS_KEY = '__Annotations'

const CLASS_PREFIX = 'org.cytoscape.view.presentation.annotations.'

/** The class name an add writes for each type (AT1). */
export const CLASS_NAMES: Readonly<Record<KnownAnnotationType, string>> = {
  Shape: `${CLASS_PREFIX}ShapeAnnotation`,
  Text: `${CLASS_PREFIX}TextAnnotation`,
  BoundedText: `${CLASS_PREFIX}BoundedTextAnnotation`,
  Image: `${CLASS_PREFIX}ImageAnnotation`,
  Arrow: `${CLASS_PREFIX}ArrowAnnotation`,
  Group: `${CLASS_PREFIX}GroupAnnotation`,
}

/** Class names and Desktop's legacy short names, by type. */
const TYPES = new Map<string, KnownAnnotationType>()
for (const [type, className] of Object.entries(CLASS_NAMES)) {
  TYPES.set(className, type as KnownAnnotationType)
  TYPES.set(type.toUpperCase(), type as KnownAnnotationType)
}

/** Classifies a `type` value (AT1, AT4). */
export const classify = (className: string): AnnotationTypeName =>
  TYPES.get(className) ?? AnnotationType.Unknown

/** AF1 fields every annotation carries, besides `type`. */
export const BASELINE_FIELDS = ['uuid', 'canvas', 'name', 'x', 'y', 'z']

const SHAPE_FIELDS = ['width', 'height', 'shapeType']

/** Per-type required fields (AF4, AF6, AF8, AF9); `customShape` is added for `CUSTOM`. */
export const REQUIRED_FIELDS: Readonly<Record<AnnotationTypeName, string[]>> = {
  Shape: SHAPE_FIELDS,
  Text: ['text'],
  BoundedText: [...SHAPE_FIELDS, 'text'],
  Image: ['URL', 'width', 'height'],
  // An arrow's are AF12 and AF13; a group's are deferred (AF17).
  Arrow: [],
  Group: [],
  Unknown: [],
}

/** The arrow keys Desktop reads as a target, in the order it tries them. */
export const ARROW_TARGETS = ['targetPoint', 'targetAnnotation', 'targetNode']

const SHAPE_STYLE = [
  'fillColor',
  'fillOpacity',
  'edgeColor',
  'edgeOpacity',
  'edgeThickness',
  'customShape',
]
const TEXT_STYLE = ['text', 'color', 'fontFamily', 'fontSize', 'fontStyle']

/**
 * Field order an edited annotation is written in (AS5): baseline, then the
 * type's fields, then the rest in the order read.
 */
export const FIELD_ORDER: Readonly<Record<AnnotationTypeName, string[]>> = {
  Shape: [...SHAPE_FIELDS, ...SHAPE_STYLE],
  Text: TEXT_STYLE,
  BoundedText: [...SHAPE_FIELDS, ...SHAPE_STYLE, ...TEXT_STYLE],
  Image: ['URL', 'width', 'height', 'opacity', 'brightness', 'contrast'],
  Arrow: [
    'sourceAnnotation',
    ...ARROW_TARGETS,
    'lineColor',
    'lineThickness',
    'sourceType',
    'sourceSize',
    'targetType',
    'targetSize',
    'targetColor',
  ],
  Group: ['memberUUIDs'],
  Unknown: [],
}

/** Numeric fields of every annotation, `z` apart (AF3). */
export const BASELINE_NUMBERS = ['x', 'y', 'rotation']

/** Numeric fields checked on a known type (AF3). */
export const TYPE_NUMBERS = [
  'width',
  'height',
  'fillOpacity',
  'edgeOpacity',
  'edgeThickness',
  'opacity',
  'fontSize',
  'lineThickness',
  'sourceSize',
  'targetSize',
]

/**
 * Fields read as numbers on a known type when their text is one: the AF3
 * fields, plus the integer fields Desktop writes (ARGB colors, enums).
 */
export const COERCED_NUMBERS = new Set([
  ...BASELINE_NUMBERS,
  'z',
  ...TYPE_NUMBERS,
  'zoom',
  'fontStyle',
  'brightness',
  'contrast',
  'sourceType',
  'targetType',
  'color',
  'fillColor',
  'edgeColor',
  'lineColor',
  'sourceColor',
  'targetColor',
])

/** What `Double.parseDouble` accepts, less NaN, Infinity and suffixes. */
export const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/
/** What `Integer.parseInt` accepts. */
export const INTEGER = /^[+-]?\d+$/
/** Any RFC 4122 UUID, any version (requirements §13, AW3). */
export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
