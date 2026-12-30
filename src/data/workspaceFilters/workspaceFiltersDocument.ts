/**
 * The FILTER tab's filters in the NDEx document of a workspace (#1162,
 * docs/specifications/FILTER_SPECIFICATION.md).
 *
 * Pure functions. The document is untrusted input: every filter is checked, and
 * one that cannot be read is logged and skipped, never repaired.
 */
import { z } from 'zod'

import { logDb } from '@/debug'
import type {
  FilterNode,
  WorkspaceFilter,
} from '@/models/FilterModel/FilterTree'
import { MAX_FILTER_CONDITIONS } from '@/models/FilterModel/impl/cyFilterJson'
import { isParentNode } from '@/models/FilterModel/impl/filterTreeImpl'
import type { WorkspaceFilters } from '@/models/FilterModel/impl/workspaceFiltersImpl'
import type { IdType } from '@/models/IdType'

import {
  deserializeWorkspaceFilter,
  serializeWorkspaceFilter,
  WorkspaceFilterRow,
} from '../db/serialization/workspaceFilter'

const LABEL = 'workspaceFilters'

/** Raised only for a change older versions would misread. */
const DOCUMENT_VERSION = 1

/** `options.filters` of a workspace document. */
export interface WorkspaceFiltersDocument {
  version: typeof DOCUMENT_VERSION
  /** Rows as in the `workspaceFilters` table. */
  filters: WorkspaceFilterRow[]
}

const documentSchema = z.object({
  version: z.literal(DOCUMENT_VERSION),
  filters: z.array(z.unknown()),
})

/** Safe to recurse: the parser limits the depth. */
const countConditions = (node: FilterNode): number =>
  isParentNode(node)
    ? node.children.reduce((sum, child) => sum + countConditions(child), 1)
    : 1

/**
 * The filters Save Workspace sends: all of them. Throws when they hold more
 * conditions than `parseWorkspaceFilters` reads: some would be missing after
 * the workspace is opened, and the next save would remove them from NDEx.
 */
export const buildWorkspaceFilters = (
  filters: WorkspaceFilters,
): WorkspaceFiltersDocument => {
  const list = Object.values(filters)
  const conditions = list.reduce(
    (sum, filter) => sum + countConditions(filter.root),
    0,
  )
  if (conditions > MAX_FILTER_CONDITIONS) {
    throw new Error(
      `the filters hold more than ${MAX_FILTER_CONDITIONS.toLocaleString('en-US')} conditions. Delete some filters or conditions and try again.`,
    )
  }
  return {
    version: DOCUMENT_VERSION,
    filters: list.map(serializeWorkspaceFilter),
  }
}

/**
 * Makes names unique ignoring case, as `uniqueFilterName` does, but in one pass:
 * that one tries every number again for each name.
 */
const createNameNumberer = (): ((name: string) => string) => {
  const taken = new Set<string>()
  const lastNumber = new Map<string, number>()
  return (name) => {
    const key = name.toLowerCase()
    let unique = name
    let number = lastNumber.get(key) ?? 1
    while (taken.has(unique.toLowerCase())) {
      number++
      unique = `${name} ${number}`
    }
    lastNumber.set(key, number)
    taken.add(unique.toLowerCase())
    return unique
  }
}

/**
 * `options.filters` of a workspace from NDEx, checked. Empty when the workspace
 * was saved without filters, or its document cannot be read.
 *
 * Each filter gets the checks of a stored row. Those between filters are made
 * here: ids and names are unique, and the limit of conditions of a filter file
 * holds for the whole list.
 */
export const parseWorkspaceFilters = (value: unknown): WorkspaceFilter[] => {
  if (value === undefined) {
    return []
  }
  const document = documentSchema.safeParse(value)
  if (!document.success) {
    logDb.warn(
      `[${LABEL}]: Ignored the filters of the workspace: ${document.error.issues[0]?.message}`,
    )
    return []
  }

  const filters = new Map<IdType, WorkspaceFilter>()
  const uniqueName = createNameNumberer()
  let conditions = 0
  for (const row of document.data.filters) {
    let filter: WorkspaceFilter
    try {
      filter = deserializeWorkspaceFilter(row)
    } catch (e) {
      logDb.warn(`[${LABEL}]: Skipped a filter that cannot be read`, e)
      continue
    }
    if (filters.has(filter.id)) {
      logDb.warn(`[${LABEL}]: Skipped a second filter ${filter.id}`)
      continue
    }
    const count = countConditions(filter.root)
    if (conditions + count > MAX_FILTER_CONDITIONS) {
      logDb.warn(
        `[${LABEL}]: Skipped filter ${filter.id}: the workspace holds more than ${MAX_FILTER_CONDITIONS} conditions`,
      )
      continue
    }
    conditions += count
    filters.set(filter.id, { ...filter, name: uniqueName(filter.name) })
  }
  return [...filters.values()]
}
