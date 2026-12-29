/**
 * The styles of a workspace in its NDEx document (#1072,
 * docs/specifications/SHARED_VISUAL_STYLES.md §4.2): the shared styles, and
 * which network uses which. A network's bypasses stay in its CX2.
 *
 * Pure functions. The document is untrusted input: every style and binding is
 * checked, and one that cannot be read is logged and skipped, never repaired.
 */
import { z } from 'zod'

import { logDb } from '@/debug'
import { styleFingerprint } from '@/models/CxModel/impl/styleFingerprint'
import { IdType } from '@/models/IdType'
import { SharedStyleState } from '@/models/StoreModel/SharedStyleStoreModel'
import {
  IMPORTED_STYLE_NAME,
  NetworkStyleBinding,
  SharedStyle,
} from '@/models/VisualStyleModel'
import {
  createBuiltinStyles,
  describeValue,
  getBuiltinStyle,
  isBuiltinStyleId,
  isFavoriteStyle,
  isSameVisualStyle,
  isStyleNameTaken,
  isStyleSavedWithWorkspace,
  isUsableRecordKey,
  uniqueRegistryStyleName,
} from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import { isSameStyleDependencies } from '@/models/VisualStyleModel/impl/styleDependenciesImpl'
import { createStyleId } from '@/models/VisualStyleModel/impl/visualStyleSetImpl'
import {
  rowToSharedStyle,
  SharedStyleRow,
  sharedStyleToRow,
} from '../db/serialization/sharedStyleRows'

const LABEL = 'workspaceStyles'

/** Raised only for a change older versions would misread. */
const DOCUMENT_VERSION = 1

/** A style in the document: a stored row without what only this browser knows. */
export type WorkspaceStyleEntry = Omit<
  SharedStyleRow,
  'favorite' | 'carriedOver'
>

/** Which style a network uses. A list entry, so no id becomes an object key. */
export interface WorkspaceStyleBinding {
  networkId: IdType
  styleId: IdType
  /**
   * When the version of the network this workspace had was modified on NDEx
   * (ms). A newer one on NDEx was changed elsewhere, even if the workspace was
   * saved after that: its CX2 then has the newer style.
   */
  networkModified?: number
}

/** `options.visualStyles` of a workspace document. */
export interface WorkspaceStylesDocument {
  version: typeof DOCUMENT_VERSION
  styles: WorkspaceStyleEntry[]
  bindings: WorkspaceStyleBinding[]
}

/** A document that was read and checked. */
export interface ParsedWorkspaceStyles {
  styles: SharedStyle[]
  /** Only to styles in `styles`, and one per network. */
  bindings: WorkspaceStyleBinding[]
}

/** What opening a workspace writes to the database. */
export interface WorkspaceStylesPlan {
  /** Rows to add, or to write over a local favorite. */
  styles: SharedStyle[]
  bindings: NetworkStyleBinding[]
}

/**
 * A modification time in milliseconds, or undefined. NDEx sends numbers, a
 * summary holds a Date, and one restored from a snapshot can hold a string.
 */
export const toTime = (value: unknown): number | undefined => {
  const time =
    value instanceof Date
      ? value.getTime()
      : typeof value === 'number' || typeof value === 'string'
        ? new Date(value).getTime()
        : NaN
  return Number.isFinite(time) ? time : undefined
}

/**
 * The styles Save Workspace sends: those the workspace owns, the presets edited
 * in it, and the other presets and carried-over favorites its networks use
 * (`isStyleSavedWithWorkspace`), each with its full content. `networkModified` is the modification time of the
 * version of a network this browser has; a binding that says which version its
 * style goes with is saved with that one.
 */
export const buildWorkspaceStyles = (
  { styles, bindings }: Pick<SharedStyleState, 'styles' | 'bindings'>,
  networkIds: readonly IdType[],
  networkModified: (networkId: IdType) => number | undefined = () => undefined,
): WorkspaceStylesDocument => {
  const inWorkspace = new Set(networkIds)
  const styleIds = new Set(Object.keys(styles))
  const saved = Object.values(bindings).filter(
    (binding) =>
      inWorkspace.has(binding.networkId) && styleIds.has(binding.styleId),
  )
  const used = new Set(saved.map((binding) => binding.styleId))
  return {
    version: DOCUMENT_VERSION,
    styles: Object.values(styles)
      .filter((style) => isStyleSavedWithWorkspace(style, used.has(style.id)))
      .map((style) => {
        const { id, name, kind, createdAt, visualStyle, dependencies } =
          sharedStyleToRow(style)
        return { id, name, kind, createdAt, visualStyle, dependencies }
      }),
    bindings: saved.map(({ networkId, styleId, networkModified: known }) => {
      // Null: saved at an unknown time. With none recorded, Open Workspace uses
      // the time of the workspace, which NDEx saves after its networks.
      const modified =
        known === null ? undefined : (known ?? networkModified(networkId))
      return {
        networkId,
        styleId,
        ...(modified !== undefined && { networkModified: modified }),
      }
    }),
  }
}

const envelopeSchema = z.object({
  version: z.literal(DOCUMENT_VERSION),
  styles: z.array(z.unknown()),
  bindings: z.array(z.unknown()),
})

const bindingSchema = z.object({
  networkId: z.string(),
  styleId: z.string(),
  networkModified: z.number().finite().optional(),
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** One style of the document, or the reason it cannot be read. */
const readStyle = (entry: unknown) => {
  if (!isRecord(entry)) {
    return rowToSharedStyle(entry)
  }
  const { id, name, createdAt, visualStyle, dependencies } = entry
  // A preset this version does not ship is an ordinary style here
  const kind =
    entry.kind === 'builtin' && typeof id === 'string' && !isBuiltinStyleId(id)
      ? 'workspace'
      : entry.kind
  // Only the known fields: whether a style is a favorite is up to this browser
  return rowToSharedStyle(
    { id, name, kind, createdAt, visualStyle, dependencies },
    { fromOtherVersion: true },
  )
}

/**
 * `options.visualStyles` of a workspace from NDEx, checked. Undefined when the
 * workspace was saved without styles, or its document cannot be read: it then
 * opens as before, each network with the style of its CX2.
 *
 * Bindings of networks other than `networkIds`, the workspace's own, are
 * skipped: such a network, added later, would open with a style chosen by the
 * document in place of its own.
 */
export const parseWorkspaceStyles = (
  value: unknown,
  networkIds: readonly IdType[],
): ParsedWorkspaceStyles | undefined => {
  if (value === undefined) {
    return undefined
  }
  const envelope = envelopeSchema.safeParse(value)
  if (!envelope.success) {
    logDb.warn(
      `[${LABEL}]: Ignored the styles of the workspace: ${envelope.error.issues[0]?.message}`,
    )
    return undefined
  }

  const styles = new Map<IdType, SharedStyle>()
  for (const entry of envelope.data.styles) {
    const result = readStyle(entry)
    if (!result.ok) {
      logDb.warn(`[${LABEL}]: Skipped a style: ${result.reason}`)
    } else if (styles.has(result.value.id)) {
      logDb.warn(`[${LABEL}]: Skipped a second style ${result.value.id}`)
    } else {
      styles.set(result.value.id, result.value)
    }
  }

  const inWorkspace = new Set(networkIds)
  const bindings = new Map<IdType, WorkspaceStyleBinding>()
  for (const entry of envelope.data.bindings) {
    const result = bindingSchema.safeParse(entry)
    if (
      !result.success ||
      !isUsableRecordKey(result.data.networkId) ||
      !inWorkspace.has(result.data.networkId) ||
      !styles.has(result.data.styleId) ||
      bindings.has(result.data.networkId)
    ) {
      logDb.warn(
        `[${LABEL}]: Skipped the style of network ${describeValue(isRecord(entry) ? entry.networkId : entry)}`,
      )
      continue
    }
    bindings.set(result.data.networkId, result.data)
  }
  return { styles: [...styles.values()], bindings: [...bindings.values()] }
}

/**
 * How a workspace's styles join the favorites this browser kept (`local`). Open
 * Workspace has already put the presets back to the originals:
 *
 * - a preset gets the changes it was saved with, so the workspace opens as saved
 *   without a "Minimal 2". Reset to Original still works;
 * - a style identical to the local favorite with its id is that favorite, which
 *   belongs to this workspace too from now on;
 * - any other is added, under a new name or id when its own is taken. A
 *   favorite is never changed.
 *
 * Networks for which `changedSince` is true were modified on NDEx since this
 * workspace last had them, so their CX2 is newer: they get no binding, and take
 * its style when they are opened. The bindings are pending: bypasses are in the
 * CX2. Each keeps which version of its network it goes with, `workspaceTime`
 * when the document did not record one: `changedSince` can miss a change.
 */
export const planWorkspaceStyles = (
  parsed: ParsedWorkspaceStyles,
  local: readonly SharedStyle[],
  changedSince: (networkId: IdType) => boolean,
  workspaceTime?: number,
): WorkspaceStylesPlan => {
  const favorites = new Map(
    local.filter(isFavoriteStyle).map((style) => [style.id, style]),
  )
  const plan: WorkspaceStylesPlan = {
    styles: [],
    bindings: [],
  }
  /** The document's style id to the id it has here. */
  const localIds = new Map<IdType, IdType>()

  const toAdd: SharedStyle[] = []
  for (const style of parsed.styles) {
    const preset = getBuiltinStyle(style.id)
    const favorite = favorites.get(style.id)
    if (preset !== undefined) {
      localIds.set(style.id, style.id)
      // A preset is stored only while it is edited
      if (
        !isSameVisualStyle(style.visualStyle, preset.visualStyle) ||
        !isSameStyleDependencies(style.dependencies, preset.dependencies)
      ) {
        const { visualStyle, dependencies } = style
        plan.styles.push({ ...preset, visualStyle, dependencies })
      }
    } else if (
      favorite !== undefined &&
      styleFingerprint(favorite.visualStyle, {
        dependencies: favorite.dependencies,
      }) ===
        styleFingerprint(style.visualStyle, {
          dependencies: style.dependencies,
        })
    ) {
      const { carriedOver: _from, ...own } = favorite
      localIds.set(style.id, style.id)
      plan.styles.push(own)
    } else {
      toAdd.push(style)
    }
  }

  // Styles whose name is free keep it, so that only the others are numbered
  const registry: SharedStyle[] = [
    ...createBuiltinStyles(),
    ...favorites.values(),
  ]
  const taken = toAdd.filter((style) => isStyleNameTaken(style.name, registry))
  const free = toAdd.filter((style) => !taken.includes(style))
  for (const style of [...free, ...taken]) {
    const added: SharedStyle = {
      ...style,
      id: favorites.has(style.id) ? createStyleId() : style.id,
      name: uniqueRegistryStyleName(style.name, registry, IMPORTED_STYLE_NAME),
    }
    localIds.set(style.id, added.id)
    registry.push(added)
    plan.styles.push(added)
  }

  for (const { networkId, styleId, networkModified } of parsed.bindings) {
    const version = networkModified ?? workspaceTime
    const localId = localIds.get(styleId)
    if (localId !== undefined && !changedSince(networkId)) {
      plan.bindings.push({
        networkId,
        styleId: localId,
        bypasses: {},
        pending: true,
        ...(version !== undefined && { networkModified: version }),
      })
    }
  }
  return plan
}
