// Group membership over an annotation list. A member names its group by
// `parent`, or the group lists it in `memberUUIDs`; either counts (Desktop
// writes both). Keys are lower-cased uuids.

import { type Annotation, AnnotationType } from '../Annotation'

const key = (uuid: string): string => uuid.toLowerCase()

/** The uuids a group lists in `memberUUIDs`, as written. */
export const memberUuidsOf = (group: Annotation): string[] =>
  String(group.fields['memberUUIDs'] ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m !== '')

/** The group holding each annotation, keyed by lower-cased uuid. */
export const groupParents = (
  list: readonly Annotation[],
): Map<string, Annotation> => {
  const byUuid = new Map<string, Annotation>()
  for (const a of list) {
    if (!byUuid.has(key(a.uuid))) {
      byUuid.set(key(a.uuid), a)
    }
  }
  const parents = new Map<string, Annotation>()
  for (const a of list) {
    if (a.type === AnnotationType.Group) {
      memberUuidsOf(a)
        .map(key)
        .filter((m) => !parents.has(m))
        .forEach((m) => parents.set(m, a))
    }
  }
  for (const a of list) {
    const parentId = a.fields['parent']
    const parent =
      parentId === undefined ? undefined : byUuid.get(key(String(parentId)))
    if (parent !== undefined) {
      parents.set(key(a.uuid), parent)
    }
  }
  return parents
}
