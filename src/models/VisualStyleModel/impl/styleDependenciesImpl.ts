/**
 * Pure functions for the dependencies of a shared style (#1155).
 *
 * Model layer: no React, no Zustand.
 */
import { StyleDependencies, StyleDependencyName } from '../StyleDependencies'

/** What a style has when nothing says otherwise, as in Cytoscape Desktop. */
export const DEFAULT_STYLE_DEPENDENCIES: StyleDependencies = Object.freeze({
  nodeSizeLocked: false,
  arrowColorMatchesEdge: false,
  nodeCustomGraphicsSizeSync: true,
})

export const STYLE_DEPENDENCY_NAMES = Object.freeze(
  Object.keys(DEFAULT_STYLE_DEPENDENCIES),
) as readonly StyleDependencyName[]

export const isStyleDependencyName = (
  name: unknown,
): name is StyleDependencyName =>
  (STYLE_DEPENDENCY_NAMES as readonly unknown[]).includes(name)

/**
 * The dependencies in a value from outside (a CX2 aspect, a stored row, a
 * workspace document), always complete and always a new object. Only an own
 * key holding a real boolean counts: `"false"` or `0` from a file must not
 * turn an option on. Anything else gets its value from `base`.
 */
export const readStyleDependencies = (
  value: unknown,
  base: StyleDependencies = DEFAULT_STYLE_DEPENDENCIES,
): StyleDependencies => {
  const read = (name: StyleDependencyName): boolean => {
    if (
      typeof value === 'object' &&
      value !== null &&
      Object.prototype.hasOwnProperty.call(value, name)
    ) {
      const own = (value as Record<string, unknown>)[name]
      if (typeof own === 'boolean') {
        return own
      }
    }
    return base[name]
  }
  return {
    nodeSizeLocked: read('nodeSizeLocked'),
    arrowColorMatchesEdge: read('arrowColorMatchesEdge'),
    nodeCustomGraphicsSizeSync: read('nodeCustomGraphicsSizeSync'),
  }
}

export const isSameStyleDependencies = (
  a: StyleDependencies,
  b: StyleDependencies,
): boolean => STYLE_DEPENDENCY_NAMES.every((name) => a[name] === b[name])

/** Stable text for a set of dependencies, for fingerprints and cache keys. */
export const styleDependenciesKey = (dependencies: StyleDependencies): string =>
  STYLE_DEPENDENCY_NAMES.map((name) => (dependencies[name] ? '1' : '0')).join(
    '',
  )
