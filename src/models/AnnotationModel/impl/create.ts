import type {
  Annotation,
  AnnotationInput,
  AnnotationInputValue,
  AnnotationValue,
} from '../Annotation'

/**
 * The types a user creates, in Desktop's toolbar order.
 * Group has no create button: grouping makes one.
 */
export const CREATABLE_TYPES = [
  'Text',
  'BoundedText',
  'Shape',
  'Image',
  'Arrow',
] as const

export type CreatableAnnotationType = (typeof CREATABLE_TYPES)[number]

/** Display names, as in Desktop's menus ("Bounded Text Annotation..."). */
export const ANNOTATION_TYPE_LABELS: Readonly<
  Record<CreatableAnnotationType, string>
> = {
  Text: 'Text',
  BoundedText: 'Bounded Text',
  Shape: 'Shape',
  Image: 'Image',
  Arrow: 'Arrow',
}

/** Style fields: what a new annotation inherits from the last one edited. */
export type AnnotationStyle = Readonly<Record<string, AnnotationInputValue>>

const SHAPE_STYLE = [
  'shapeType',
  'fillColor',
  'fillOpacity',
  'edgeColor',
  'edgeOpacity',
  'edgeThickness',
]
const TEXT_STYLE = ['color', 'fontFamily', 'fontSize', 'fontStyle']

/**
 * Style keys per type. Position, size, name, text, URL and arrow ends are
 * not style (Desktop's style clipboard, `AnnotationClipboard.java:44-63`).
 */
export const STYLE_KEYS: Readonly<
  Record<CreatableAnnotationType, readonly string[]>
> = {
  Shape: SHAPE_STYLE,
  Text: TEXT_STYLE,
  BoundedText: [...SHAPE_STYLE, ...TEXT_STYLE],
  Image: [
    'edgeColor',
    'edgeOpacity',
    'edgeThickness',
    'opacity',
    'brightness',
    'contrast',
  ],
  Arrow: [
    'lineColor',
    'lineThickness',
    'sourceType',
    'sourceSize',
    'sourceColor',
    'targetType',
    'targetSize',
    'targetColor',
  ],
}

const BLACK = -16777216
/** `Color.GRAY`: Desktop's shape editor starts its colour buttons grey. */
const GREY = -8355712

const SHAPE_DEFAULTS = {
  shapeType: 'RECTANGLE',
  fillOpacity: 100,
  edgeColor: GREY,
  edgeOpacity: 100,
  edgeThickness: 1,
}
const TEXT_DEFAULTS = {
  color: BLACK,
  fontFamily: 'Arial',
  // Desktop's editor size combo starts at 14.
  fontSize: 14,
  fontStyle: 0,
}

/** Desktop editor defaults, used until a style of the type is edited. */
export const DEFAULT_STYLES: Readonly<
  Record<CreatableAnnotationType, AnnotationStyle>
> = {
  Shape: SHAPE_DEFAULTS,
  Text: TEXT_DEFAULTS,
  BoundedText: { ...SHAPE_DEFAULTS, ...TEXT_DEFAULTS },
  Image: {
    edgeColor: BLACK,
    edgeOpacity: 100,
    edgeThickness: 1,
    opacity: 1,
    brightness: 0,
    contrast: 0,
  },
  // A new Desktop arrow: open head at the target, none at the source,
  // sizes 1 (`ArrowAnnotationImpl.java:52-65`).
  Arrow: {
    lineColor: BLACK,
    lineThickness: 1,
    sourceType: 5,
    sourceSize: 1,
    targetType: 4,
    targetSize: 1,
  },
}

/** The text a new Text or Bounded Text annotation shows. */
export const DEFAULT_TEXT = 'Text'

/** Size of a new Shape or Bounded Text, network units. */
export const DEFAULT_SIZE: Readonly<
  Record<'Shape' | 'BoundedText', { width: number; height: number }>
> = {
  Shape: { width: 100, height: 100 },
  BoundedText: { width: 100, height: 40 },
}

const isCreatable = (type: string): type is CreatableAnnotationType =>
  (CREATABLE_TYPES as readonly string[]).includes(type)

/** The style fields an annotation holds, for the next one of its type. */
export const styleOf = (annotation: Annotation): AnnotationStyle => {
  if (!isCreatable(annotation.type)) {
    return {}
  }
  const style: Record<string, AnnotationInputValue> = {}
  for (const key of STYLE_KEYS[annotation.type]) {
    const value = annotation.fields[key]
    if (value !== undefined) {
      style[key] = value
    }
  }
  return style
}

/** Where an arrow ends, as in Desktop: another annotation, a node, a point. */
export type ArrowEnd =
  | { readonly kind: 'annotation'; readonly uuid: string }
  | {
      readonly kind: 'node'
      readonly nodeId: string
      readonly x: number
      readonly y: number
    }
  | { readonly kind: 'point'; readonly x: number; readonly y: number }

/**
 * What a create writes. Shape, Text and Bounded Text sit with their top-left
 * corner at `x, y` (Desktop `AddAnnotationTask.java:115-118`); an image is
 * centred there (`:121-142`). An arrow's `x, y` is the top-left of its line;
 * Desktop recomputes it from the ends.
 */
export type NewAnnotation = { readonly style?: AnnotationStyle } & (
  | {
      readonly type: 'Shape' | 'Text' | 'BoundedText'
      readonly x: number
      readonly y: number
      readonly text?: string
      /**
       * The size a click-drag drew, network units (Shape and Bounded Text).
       * Both are needed; without them the type's `DEFAULT_SIZE` applies.
       */
      readonly width?: number
      readonly height?: number
    }
  | {
      readonly type: 'Image'
      readonly x: number
      readonly y: number
      readonly url: string
      readonly width: number
      readonly height: number
    }
  | {
      readonly type: 'Arrow'
      readonly x: number
      readonly y: number
      readonly source: string
      readonly target: ArrowEnd
    }
)

/**
 * `<Type> N`, one past the highest N in use (Desktop
 * `CyAnnotator.getDefaultAnnotationName`).
 */
const defaultName = (
  list: readonly Annotation[],
  type: CreatableAnnotationType,
): string => {
  const label = ANNOTATION_TYPE_LABELS[type]
  const pattern = new RegExp(`^${label} (\\d+)$`)
  let highest = 0
  for (const a of list) {
    const match = pattern.exec(String(a.fields['name'] ?? ''))
    if (match !== null) {
      highest = Math.max(highest, Number(match[1]))
    }
  }
  return `${label} ${highest + 1}`
}

/** Text types are named by their first non-blank line (`BoundedTextAnnotationImpl.java:118-123`). */
const textName = (text: string): string =>
  text.split('\\n').find((line) => line.trim() !== '') ?? text

const point = (x: number, y: number): string => `${x},${y}`

/**
 * `url` as an `__Annotations` `URL` value. The format has no escape for `|`
 * or `=` (Desktop splits on both), so they become `%7C` and `%3D`. A `%`
 * that already starts `(25)*3D` or `(25)*7C` gains a `25`, so
 * `imageUrlFromToken` restores the exact URL. A server parses `%3D` in a
 * query differently from `=`, so the painter loads `imageUrlFromToken`.
 */
export const imageUrlToken = (url: string): string =>
  url
    .trim()
    .replace(/%(?=(?:25)*(?:3D|7C))/g, '%25')
    .replace(/\|/g, '%7C')
    .replace(/=/g, '%3D')

/**
 * The URL an `__Annotations` `URL` value names: `imageUrlToken` undone. A
 * value without `%3D` or `%7C` (every Desktop-written URL) is returned as is.
 */
export const imageUrlFromToken = (token: string): string =>
  token.replace(/%25(?=(?:25)*(?:3D|7C))|%3D|%7C/g, (m) =>
    m === '%3D' ? '=' : m === '%7C' ? '|' : '%',
  )

/**
 * The input that creates `spec` in `list`: the type's defaults, the style
 * given over them (style keys only), then the placement. Font sizes are
 * whole: Desktop saves them as an int.
 */
export const newAnnotationInput = (
  list: readonly Annotation[],
  spec: NewAnnotation,
): AnnotationInput => {
  const style: Record<string, AnnotationInputValue> = {
    ...DEFAULT_STYLES[spec.type],
  }
  for (const key of STYLE_KEYS[spec.type]) {
    const value = spec.style?.[key]
    if (value !== undefined) {
      style[key] = value
    }
  }
  if (typeof style['fontSize'] === 'number') {
    style['fontSize'] = Math.max(1, Math.round(style['fontSize']))
  }

  const fields: Record<string, AnnotationInputValue> = {}
  switch (spec.type) {
    case 'Shape':
    case 'BoundedText':
    case 'Text': {
      const text = spec.text ?? DEFAULT_TEXT
      fields['name'] =
        spec.type === 'Shape' ? defaultName(list, spec.type) : textName(text)
      fields['x'] = spec.x
      fields['y'] = spec.y
      fields['rotation'] = 0
      if (spec.type !== 'Text') {
        const { width = 0, height = 0 } = spec
        const size =
          width > 0 && height > 0 ? { width, height } : DEFAULT_SIZE[spec.type]
        fields['width'] = size.width
        fields['height'] = size.height
      }
      Object.assign(fields, style)
      if (spec.type !== 'Shape') {
        fields['text'] = text
      }
      break
    }
    case 'Image':
      fields['name'] = defaultName(list, spec.type)
      fields['x'] = spec.x - spec.width / 2
      fields['y'] = spec.y - spec.height / 2
      fields['rotation'] = 0
      fields['URL'] = imageUrlToken(spec.url)
      fields['width'] = spec.width
      fields['height'] = spec.height
      fields['shapeType'] = 'RECTANGLE'
      Object.assign(fields, style)
      break
    case 'Arrow': {
      fields['name'] = defaultName(list, spec.type)
      fields['x'] = spec.x
      fields['y'] = spec.y
      fields['sourceAnnotation'] = spec.source
      const { target } = spec
      if (target.kind === 'annotation') {
        fields['targetAnnotation'] = target.uuid
      } else if (target.kind === 'node') {
        fields['targetNode'] = point(target.x, target.y)
      } else {
        fields['targetPoint'] = point(target.x, target.y)
      }
      Object.assign(fields, style)
      break
    }
  }
  return { type: spec.type, canvas: 'foreground', fields }
}

/**
 * A Desktop colour as `#rrggbb` and alpha 0-255: a signed ARGB int, or
 * `#rrggbb` text (`ViewUtils.java:84-140`). `undefined` for no colour or a
 * gradient.
 */
export const colorToHex = (
  value: AnnotationValue | undefined,
): { hex: string; alpha: number } | undefined => {
  if (typeof value === 'number' && Number.isInteger(value)) {
    const argb = value >>> 0
    return {
      hex: `#${(argb & 0xffffff).toString(16).padStart(6, '0')}`,
      alpha: argb >>> 24,
    }
  }
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) {
    return { hex: value.toLowerCase(), alpha: 255 }
  }
  return undefined
}

/** `#rrggbb` and alpha 0-255 as the signed ARGB int Desktop writes. */
export const hexToColor = (hex: string, alpha = 255): number =>
  ((alpha & 0xff) << 24) | (parseInt(hex.slice(1, 7), 16) & 0xffffff)
