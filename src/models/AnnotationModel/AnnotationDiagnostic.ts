import type { Annotation } from './Annotation'

/**
 * Read checks: the codes and severities of cx2 `validate` (requirements
 * §13). An error marks a string that stops Desktop loading annotations.
 */
export const AnnotationReadCode = {
  /** A token that is not one `key=value` pair, or a repeated key. */
  TokenMalformed: 'AS4',
  /** No `type`, `uuid`, `canvas`, `name`, `x`, `y` or `z`. */
  MissingBaselineField: 'AF1',
  InvalidCanvas: 'AF2',
  NotANumber: 'AF3',
  MissingShapeField: 'AF4',
  MissingTextField: 'AF6',
  MissingBoundedTextField: 'AF8',
  MissingImageField: 'AF9',
  /** No arrow target, or more than one. */
  ArrowTargetCount: 'AF12',
  UnresolvedSource: 'AF13',
  UnresolvedTarget: 'AF14',
  ZNotInteger: 'AF19',
  MalformedUuid: 'AW3',
  DuplicateUuid: 'AW15',
} as const

/** Write checks (requirements §9.1). Each is an error and blocks the change. */
export const AnnotationWriteCode = {
  UnknownType: 'UNKNOWN_ANNOTATION_TYPE',
  ImmutableField: 'IMMUTABLE_FIELD',
  UuidCollision: 'UUID_COLLISION',
  MalformedUuid: 'MALFORMED_UUID',
  InvalidCanvas: 'INVALID_CANVAS',
  MissingRequiredField: 'MISSING_REQUIRED_FIELD',
  FieldTypeMismatch: 'FIELD_TYPE_MISMATCH',
  MissingArrowTarget: 'MISSING_ARROW_TARGET',
  AmbiguousArrowTarget: 'AMBIGUOUS_ARROW_TARGET',
  UnresolvedReference: 'UNRESOLVED_ANNOTATION_REFERENCE',
  NotFound: 'ANNOTATION_NOT_FOUND',
  InvalidIndex: 'INVALID_INDEX',
  MalformedDeclaration: 'MALFORMED_ATTRIBUTE_DECLARATION',
  /** A key or value holds `|` or `=`, which the format cannot escape (AS4). */
  ParseFailure: 'PARSE_FAILURE',
  /**
   * The network's list was loaded without a summary to save it to (a Sub
   * Network Viewer network), so a write would be lost on the next load.
   */
  ReadOnly: 'ANNOTATIONS_READ_ONLY',
} as const

export type AnnotationCode =
  | (typeof AnnotationReadCode)[keyof typeof AnnotationReadCode]
  | (typeof AnnotationWriteCode)[keyof typeof AnnotationWriteCode]

export interface AnnotationDiagnostic {
  readonly code: AnnotationCode
  readonly severity: 'error' | 'warning'
  readonly message: string
  /** List index of the string (read) or of the batch input (write). */
  readonly index?: number
}

/**
 * The outcome of a change. `ok` is false when any diagnostic is an error;
 * `annotations` is then the list passed in, unchanged.
 */
export interface AnnotationResult<T = void> {
  readonly ok: boolean
  readonly value?: T
  readonly annotations: readonly Annotation[]
  readonly diagnostics: readonly AnnotationDiagnostic[]
}
