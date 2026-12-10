// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Guard for a CX2's styles surviving every CX2 boundary (#1060).
 *
 * `createCyNetworkFromCx2` populates `CyNetwork.visualStyleSet` with every
 * style the document carries (a legacy multi-style `cyWebVisualStyles` aspect
 * holds several). `bindStylesOfCyNetwork(networkId, cyNetwork, …)` registers
 * all of them and binds the network to the active one, but only when it is
 * handed the `CyNetwork` (or something carrying its `visualStyleSet`). A path
 * that hands it `{ visualStyle }` alone silently drops the document's other
 * styles, with no error and no failing type check: the set is optional by
 * design, for sources that have just one style.
 *
 * On the way out, a network becoming CX2 needs its set (the one-entry snapshot
 * `getVisualStyleSetSnapshot` builds) to keep its style's name and id.
 *
 * The rules are textual on purpose: the type system cannot express them.
 */

const SRC = join(__dirname, '..')

const collect = (dir: string, out: string[] = []): string[] => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      collect(full, out)
    } else if (/\.tsx?$/.test(entry) && !/\.(test|spec)\.tsx?$/.test(entry)) {
      out.push(full)
    }
  }
  return out
}

/** Produces a CyNetwork from CX2 — anything downstream may need the set. */
const CX2_TO_CY_NETWORK =
  /\b(createCyNetworkFromCx2|getCyNetworkFromCx2|fetchUrlCx)\s*\(/

/** Consumes a CyNetwork into CX2 — the set has to be supplied by the caller. */
const CY_NETWORK_TO_CX2 = /\bexportCyNetworkToCx2\s*\(/

/** Binds a style from an object literal rather than a whole CyNetwork. */
const BINDS_ACTIVE_STYLE_ONLY = /\bbindStylesOfCyNetwork\(\s*[^,]+,\s*\{/

const CARRIES_STYLE_SET = /\bvisualStyleSet\b/

/**
 * Paths that bind a style without the set, for a stated reason.
 *
 * `MergeDialog` binds the merged network's style only when the first source
 * network is not loaded: a merged network has no CX2 of its own, and the style
 * it shares is that network's active one.
 *
 * Add an entry only with a reason, and only when the omission is deliberate.
 */
const DELIBERATE_OMISSIONS = new Set([
  'features/MergeNetworks/components/MergeDialog.tsx',
])

const sources = collect(SRC).map((file) => ({
  path: relative(SRC, file).split('\\').join('/'),
  text: readFileSync(file, 'utf8'),
}))

describe("a CX2's styles survive the CX2 boundary", () => {
  it('finds the CX2 conversion and export sites it is guarding', () => {
    // A rename that silently emptied both rules would make every assertion
    // below vacuously pass.
    expect(
      sources.filter(({ text }) => CX2_TO_CY_NETWORK.test(text)).length,
    ).toBeGreaterThan(3)
    expect(
      sources.filter(({ text }) => CY_NETWORK_TO_CX2.test(text)).length,
    ).toBeGreaterThan(3)
  })

  it('binds the whole CyNetwork wherever a CX2 becomes a registered network', () => {
    const dropped = sources
      .filter(
        ({ path, text }) =>
          CX2_TO_CY_NETWORK.test(text) &&
          BINDS_ACTIVE_STYLE_ONLY.test(text) &&
          !DELIBERATE_OMISSIONS.has(path),
      )
      .map(({ path }) => path)

    expect(dropped).toEqual([])
  })

  it('carries the style set wherever a network becomes CX2', () => {
    const dropped = sources
      .filter(
        ({ text }) =>
          CY_NETWORK_TO_CX2.test(text) && !CARRIES_STYLE_SET.test(text),
      )
      .map(({ path }) => path)

    expect(dropped).toEqual([])
  })

  it('keeps every deliberate omission real', () => {
    // A stale allowlist entry is a hole: the file could stop handling styles
    // entirely, or start carrying the set, and the exemption would linger.
    const stale = [...DELIBERATE_OMISSIONS].filter((path) => {
      const source = sources.find((entry) => entry.path === path)
      return source === undefined || !BINDS_ACTIVE_STYLE_ONLY.test(source.text)
    })

    expect(stale).toEqual([])
  })
})
