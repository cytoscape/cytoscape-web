/**
 * Shared vocabulary of the Explore tab: the names the generated UI (and the
 * LLM that writes it) may use. Every list here is an allow-list: a value
 * outside it is rejected by the component schemas, not interpreted.
 */

/** Which table of the current network a component reads. */
export const TABLE_KINDS = ['node', 'edge'] as const
export type TableKind = (typeof TABLE_KINDS)[number]

/**
 * Comparisons a rule may use. REGEX is deliberately absent: a pattern written
 * by a model (or planted in a network to steer one) can take exponential time
 * to evaluate on a crafted value (ReDoS).
 */
export const RULE_OPS = [
  '==',
  '!=',
  '>',
  '>=',
  '<',
  '<=',
  'between',
  'contains',
] as const
export type RuleOp = (typeof RULE_OPS)[number]

/**
 * A condition on one column, shared by the Select and Filter actions so both
 * act on exactly the same elements.
 */
export interface Rule {
  readonly table: TableKind
  readonly column: string
  readonly op: RuleOp
  readonly value: string | number | boolean
  /** Upper bound, for `between` only */
  readonly value2?: number
}

/** Value transforms a numeric axis may apply before plotting. */
export const AXIS_TRANSFORMS = ['none', 'log2', 'log10', 'neglog10'] as const
export type AxisTransform = (typeof AXIS_TRANSFORMS)[number]

/** Aggregations a bar chart may apply per category. */
export const BAR_AGGREGATES = ['count', 'sum', 'mean'] as const
export type BarAggregate = (typeof BAR_AGGREGATES)[number]

/** Visual properties the Style action may map, by friendly name. */
export const STYLE_TARGETS = [
  'nodeColor',
  'nodeBorderColor',
  'nodeSize',
  'edgeColor',
  'edgeWidth',
] as const
export type StyleTarget = (typeof STYLE_TARGETS)[number]

/** How a Style action maps a column onto a property. */
export const STYLE_KINDS = ['continuous', 'discrete'] as const
export type StyleKind = (typeof STYLE_KINDS)[number]
