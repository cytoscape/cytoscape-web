// A patch between two `__Annotations` lists, for undo entries. It names the
// target list in terms of the list it is applied to, so an unchanged
// annotation costs a number and a changed one costs its changed fields. An
// image's `data:` URL is stored only by the entry that adds or removes it.

/**
 * One field of a changed annotation: the `key=value` text to write, or
 * `[key]` to keep the field the annotation has when the patch is applied.
 */
export type AnnotationTokenPatch = string | readonly [string]

/**
 * One or more annotations of the target list, in order:
 *
 * - a number: the annotation at that index of the current list, unchanged;
 * - `[start, count]`: `count` unchanged annotations from index `start`;
 * - `{ i, t }`: the annotation at index `i` with its fields rewritten as `t`;
 * - a string: an annotation the current list does not hold.
 */
export type AnnotationListPatchItem =
  | number
  | readonly [number, number]
  | { readonly i: number; readonly t: readonly AnnotationTokenPatch[] }
  | string

export interface AnnotationListPatch {
  /** How many annotations the list the patch applies to holds. */
  readonly from: number
  readonly to: readonly AnnotationListPatchItem[]
}

const keyOf = (token: string): string | undefined => {
  const at = token.indexOf('=')
  return at < 0 ? undefined : token.slice(0, at)
}

/** Each field's token by key; a key written twice is left out. */
const tokensByKey = (tokens: readonly string[]): Map<string, string> => {
  const byKey = new Map<string, string>()
  const repeated = new Set<string>()
  for (const token of tokens) {
    const key = keyOf(token)
    if (key === undefined) continue
    if (byKey.has(key)) repeated.add(key)
    byKey.set(key, token)
  }
  repeated.forEach((key) => byKey.delete(key))
  return byKey
}

const uuidOf = (raw: string): string | undefined =>
  tokensByKey(raw.split('|')).get('uuid')?.toLowerCase()

const diffTokens = (from: string, to: string): AnnotationTokenPatch[] => {
  const held = tokensByKey(from.split('|'))
  return to.split('|').map((token) => {
    const key = keyOf(token)
    return key !== undefined && held.get(key) === token ? [key] : token
  })
}

/** Indices of `list` by `keyFn`, each key's indices in list order. */
const indexBy = (
  list: readonly string[],
  keyFn: (raw: string) => string | undefined,
): Map<string, number[]> => {
  const out = new Map<string, number[]>()
  list.forEach((raw, index) => {
    const key = keyFn(raw)
    if (key === undefined) return
    const indices = out.get(key)
    if (indices === undefined) out.set(key, [index])
    else indices.push(index)
  })
  return out
}

/**
 * The patch that turns the `__Annotations` strings `from` into `to`. An
 * annotation is matched to the same string in `from`, else to the one with
 * its `uuid`.
 */
export const diffAnnotationStrings = (
  from: readonly string[],
  to: readonly string[],
): AnnotationListPatch => {
  const used = new Set<number>()
  const take = (indices: number[] | undefined): number | undefined => {
    const index = indices?.find((i) => !used.has(i))
    if (index !== undefined) used.add(index)
    return index
  }
  const same = indexBy(from, (raw) => raw)
  const matched = to.map((raw) => take(same.get(raw)))
  const byUuid = indexBy(from, uuidOf)

  const items: AnnotationListPatchItem[] = []
  to.forEach((raw, j) => {
    const index = matched[j]
    if (index !== undefined) {
      const last = items.at(-1)
      if (typeof last === 'number' && last + 1 === index) {
        items[items.length - 1] = [last, 2]
      } else if (Array.isArray(last) && last[0] + last[1] === index) {
        items[items.length - 1] = [last[0], last[1] + 1]
      } else {
        items.push(index)
      }
      return
    }
    const uuid = uuidOf(raw)
    const changed = uuid === undefined ? undefined : take(byUuid.get(uuid))
    items.push(
      changed === undefined
        ? raw
        : { i: changed, t: diffTokens(from[changed], raw) },
    )
  })
  return { from: from.length, to: items }
}

const stale = (): Error =>
  new Error('the annotation list changed since the undo entry was recorded')

/**
 * The `__Annotations` strings `patch` describes, given the `current` list.
 * Throws when `patch` is malformed or `current` is not the list it was made
 * against: another length, or a changed annotation lacking a kept field.
 */
export const applyAnnotationPatch = (
  patch: AnnotationListPatch,
  current: readonly string[],
): string[] => {
  if (
    typeof patch !== 'object' ||
    patch === null ||
    !Array.isArray(patch.to) ||
    typeof patch.from !== 'number'
  ) {
    throw new Error('malformed annotation patch')
  }
  if (patch.from !== current.length) {
    throw stale()
  }
  const at = (index: unknown): string => {
    if (
      typeof index !== 'number' ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= current.length
    ) {
      throw new Error('malformed annotation patch')
    }
    return current[index]
  }
  const out: string[] = []
  for (const item of patch.to as readonly AnnotationListPatchItem[]) {
    if (typeof item === 'string') {
      out.push(item)
    } else if (typeof item === 'number') {
      out.push(at(item))
    } else if (Array.isArray(item)) {
      const [start, count] = item
      for (let k = 0; k < count; k++) out.push(at(start + k))
    } else if (
      typeof item === 'object' &&
      item !== null &&
      Array.isArray((item as { t?: unknown }).t)
    ) {
      const { i, t } = item as { i: number; t: readonly AnnotationTokenPatch[] }
      const held = tokensByKey(at(i).split('|'))
      out.push(
        t
          .map((token) => {
            if (typeof token === 'string') return token
            const kept = held.get(token[0])
            if (kept === undefined) throw stale()
            return kept
          })
          .join('|'),
      )
    } else {
      throw new Error('malformed annotation patch')
    }
  }
  return out
}
