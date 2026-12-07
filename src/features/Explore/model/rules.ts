import { DisplayMode } from '../../../models/FilterModel/DisplayMode'
import {
  type ColumnFilterNode,
  ColumnFilterTarget,
  type CompositeFilterNode,
  FilterPredicate,
  FilterTypeId,
  MatchType,
} from '../../../models/FilterModel/FilterTree'
import {
  createFilterContext,
  evaluateFilter,
} from '../../../models/FilterModel/impl/evaluateFilter'
import type { IdType } from '../../../models/IdType'
import type { Network } from '../../../models/NetworkModel'
import type { Table } from '../../../models/TableModel/Table'
import type { Rule, RuleOp } from './exploreTypes'

const PREDICATES: Record<Exclude<RuleOp, 'between'>, FilterPredicate> = {
  '==': FilterPredicate.IS,
  '!=': FilterPredicate.IS_NOT,
  '>': FilterPredicate.GREATER_THAN,
  '>=': FilterPredicate.GREATER_THAN_OR_EQUAL,
  '<': FilterPredicate.LESS_THAN,
  '<=': FilterPredicate.LESS_THAN_OR_EQUAL,
  contains: FilterPredicate.CONTAINS,
}

const NUMERIC_OPS: ReadonlySet<RuleOp> = new Set(['>', '>=', '<', '<='])

/** Why a rule cannot run, or undefined when it can. */
export const ruleProblem = (rule: Rule): string | undefined => {
  if (NUMERIC_OPS.has(rule.op) && typeof rule.value !== 'number') {
    return `"${rule.op}" needs a number`
  }
  if (rule.op === 'between') {
    if (typeof rule.value !== 'number' || typeof rule.value2 !== 'number') {
      return '"between" needs two numbers'
    }
  }
  if (rule.op === 'contains' && typeof rule.value !== 'string') {
    return '"contains" needs text'
  }
  if (typeof rule.value === 'number' && !Number.isFinite(rule.value)) {
    return 'The value is not a finite number'
  }
  return undefined
}

/**
 * The FILTER tab condition for a rule: the same predicates the FILTER tab
 * evaluates, so selecting with a rule and applying the filter made from it
 * pick the same elements.
 */
export const ruleToColumnFilter = (rule: Rule): ColumnFilterNode => {
  const target =
    rule.table === 'node' ? ColumnFilterTarget.NODES : ColumnFilterTarget.EDGES
  if (rule.op === 'between') {
    const a = rule.value as number
    const b = rule.value2 as number
    return {
      type: FilterTypeId.Column,
      columnName: rule.column,
      target,
      predicate: FilterPredicate.BETWEEN,
      criterion: [Math.min(a, b), Math.max(a, b)],
      caseSensitive: false,
      anyMatch: true,
    }
  }
  return {
    type: FilterTypeId.Column,
    columnName: rule.column,
    target,
    predicate: PREDICATES[rule.op],
    criterion: rule.value,
    caseSensitive: false,
    anyMatch: true,
  }
}

/** A filter root holding just the rule. */
export const ruleToFilterRoot = (rule: Rule): CompositeFilterNode => ({
  type: FilterTypeId.Composite,
  matchType: MatchType.ALL,
  children: [ruleToColumnFilter(rule)],
})

/** The ids of the rule's table that pass it. */
export const evaluateRule = (
  rule: Rule,
  network: Network,
  nodeTable: Table,
  edgeTable: Table,
): IdType[] => {
  const ctx = createFilterContext(network, nodeTable, edgeTable)
  const result = evaluateFilter(ctx, ruleToFilterRoot(rule), DisplayMode.SELECT)
  if (result === undefined) return []
  return rule.table === 'node' ? result.nodeIds : result.edgeIds
}

/** "degree > 5" */
export const describeRule = (rule: Rule): string =>
  rule.op === 'between'
    ? `${rule.column} between ${String(rule.value)} and ${String(rule.value2)}`
    : `${rule.column} ${rule.op} ${typeof rule.value === 'string' ? `"${rule.value}"` : String(rule.value)}`
