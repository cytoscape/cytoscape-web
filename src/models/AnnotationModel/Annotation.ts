/**
 * One Cytoscape Desktop network annotation, read from an element of the
 * `__Annotations` network attribute. Each element is a `|`-separated list of
 * `key=value` pairs; see `AnnotationModel_docs/AnnotationModel.md`.
 */

/** The six types Desktop draws, and `Unknown` for any other class name. */
export const AnnotationType = {
  Shape: 'Shape',
  Text: 'Text',
  BoundedText: 'BoundedText',
  Image: 'Image',
  Arrow: 'Arrow',
  Group: 'Group',
  Unknown: 'Unknown',
} as const

export type AnnotationType =
  (typeof AnnotationType)[keyof typeof AnnotationType]

/** The type an add may create: every type but `Unknown` (AT3). */
export type KnownAnnotationType = Exclude<AnnotationType, 'Unknown'>

export type AnnotationCanvas = 'foreground' | 'background'

/**
 * A field value. Known numeric fields that parse as numbers are numbers;
 * every other value is the string as written.
 */
export type AnnotationValue = string | number

export interface Annotation {
  /** The string this annotation serializes to: the imported one until edited. */
  readonly raw: string
  /**
   * The `uuid` field. A string with no `uuid` gets a generated one, written
   * out only once the annotation is edited (Desktop does the same).
   */
  readonly uuid: string
  /** The `type` field as written: a class name or a legacy short name. */
  readonly className: string
  readonly type: AnnotationType
  /** `foreground` unless the string says `background` (Desktop's reading). */
  readonly canvas: AnnotationCanvas
  /** Every other field, in the order read. `uuid`, `type`, `canvas` are not here. */
  readonly fields: Readonly<Record<string, AnnotationValue>>
  /**
   * Each field's text as last written. Serializing an edited annotation keeps
   * a number's original text (`1.0`, not `1`) while its value is unchanged.
   */
  readonly text: Readonly<Record<string, string>>
}

/** A field value an add or update may pass. Booleans are written as text. */
export type AnnotationInputValue = string | number | boolean

export interface AnnotationInput {
  /** Generated (v4) when absent. */
  readonly uuid?: string
  readonly type: KnownAnnotationType
  readonly canvas: AnnotationCanvas
  readonly fields: Readonly<Record<string, AnnotationInputValue>>
}

export interface AnnotationPatch {
  readonly canvas?: AnnotationCanvas
  /** `undefined` deletes the field. `uuid` and `type` are rejected (AW8). */
  readonly fields?: Readonly<Record<string, AnnotationInputValue | undefined>>
}

/** One entry of a batch update. */
export interface AnnotationUpdate {
  readonly uuid: string
  readonly patch: AnnotationPatch
}
