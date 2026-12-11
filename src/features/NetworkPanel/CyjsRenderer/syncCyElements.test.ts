// @vitest-environment node
import cytoscape, { Core, ElementDefinition } from 'cytoscape'
import { describe, expect, it } from 'vitest'

import { BUNDLED_EDGE_CLASS } from './cyjsFactoryUtil'
import { syncCyElements } from './syncCyElements'

const node = (id: string, data: Record<string, unknown> = {}) =>
  ({
    group: 'nodes',
    data: { id, ...data },
    position: { x: 1, y: 2 },
  }) as ElementDefinition

const edge = (
  id: string,
  source: string,
  target: string,
  bundled: boolean = false,
) =>
  ({
    group: 'edges',
    data: { id, source, target },
    ...(bundled ? { classes: BUNDLED_EDGE_CLASS } : {}),
  }) as ElementDefinition

const createCy = (elements: ElementDefinition[]): Core =>
  cytoscape({ headless: true, styleEnabled: true, elements })

describe('syncCyElements', () => {
  it('adds missing elements and removes stale ones, keeping the rest', () => {
    const cy = createCy([
      node('a'),
      node('b'),
      node('c'),
      edge('ab', 'a', 'b'),
      edge('bc', 'b', 'c'),
    ])
    const a = cy.getElementById('a')[0]

    syncCyElements(
      cy,
      [node('a'), node('b'), node('d')],
      [edge('ab', 'a', 'b'), edge('bd', 'b', 'd')],
    )

    expect(cy.nodes().map((n) => n.id())).toEqual(['a', 'b', 'd'])
    expect(cy.edges().map((e) => e.id())).toEqual(['ab', 'bd'])
    expect(cy.getElementById('a')[0] === a).toBe(true)
    expect(cy.getElementById('d').position('x')).toBe(1)
  })

  it('replaces an edge whose id now joins other nodes', () => {
    const cy = createCy([node('a'), node('b'), edge('e', 'a', 'b')])

    syncCyElements(cy, [node('a'), node('b')], [edge('e', 'b', 'a')])

    expect(cy.getElementById('e').source().id()).toBe('b')
    expect(cy.getElementById('e').target().id()).toBe('a')
  })

  it('updates the data and the bundled class of elements it keeps', () => {
    const cy = createCy([node('a', { w: 1 }), node('b'), edge('e', 'a', 'b')])

    syncCyElements(
      cy,
      [node('a'), node('b')],
      [edge('e', 'a', 'b', true), edge('f', 'b', 'a', true)],
    )

    expect(cy.getElementById('a').data('w')).toBeUndefined()
    expect(cy.getElementById('e').hasClass(BUNDLED_EDGE_CLASS)).toBe(true)
    expect(cy.getElementById('f').hasClass(BUNDLED_EDGE_CLASS)).toBe(true)

    syncCyElements(cy, [node('a'), node('b')], [edge('e', 'a', 'b')])
    expect(cy.getElementById('e').hasClass(BUNDLED_EDGE_CLASS)).toBe(false)
  })
})
