/**
 * syncCyElements.ts
 *
 * Brings the elements of a Cytoscape.js instance to a new topology without
 * redrawing the ones that stay (Q-34).
 *
 * `cy.add` styles only the added elements and their connected nodes, and
 * `cy.remove` only the removed ones, so a node added to or deleted from a
 * large network costs that node, not the whole graph.
 */
import type { Core, ElementDefinition } from 'cytoscape'

import { BUNDLED_EDGE_CLASS } from './cyjsFactoryUtil'
import { applyCyElementData } from './cyjsRenderUtil'

const idOf = (definition: ElementDefinition): string =>
  definition.data.id as string

/**
 * Make the elements of `cy` match `nodes` and `edges` (createCyElements in
 * cyjsFactoryUtil.ts):
 *   - remove the elements without a definition, and an edge whose id now
 *     joins other nodes;
 *   - add the definitions without an element, selected and placed as the
 *     definition says;
 *   - give the elements that stay the data and bundled class of their
 *     definition. Adding or removing an edge can bundle or unbundle the edges
 *     beside it, and change which value the stylesheet's base rule holds.
 *
 * Selection and position of the elements that stay are left alone: their own
 * effects sync them. Call inside cy.startBatch() / cy.endBatch().
 */
export const syncCyElements = (
  cy: Core,
  nodes: ElementDefinition[],
  edges: ElementDefinition[],
): void => {
  const nodeIds = new Set(nodes.map(idOf))
  const edgeById = new Map(edges.map((edge) => [idOf(edge), edge]))

  // Removing a node removes its edges, so edges are checked after
  const staleNodes = cy.nodes().filter((node) => !nodeIds.has(node.id()))
  if (staleNodes.nonempty()) cy.remove(staleNodes)
  const staleEdges = cy.edges().filter((edge) => {
    const definition = edgeById.get(edge.id())
    return (
      definition === undefined ||
      definition.data.source !== edge.data('source') ||
      definition.data.target !== edge.data('target')
    )
  })
  if (staleEdges.nonempty()) cy.remove(staleEdges)

  const isMissing = (definition: ElementDefinition): boolean =>
    cy.getElementById(idOf(definition)).empty()
  const newNodes = nodes.filter(isMissing)
  const newEdges = edges.filter(isMissing)
  const keptNodes = nodes.filter((node) => !isMissing(node))
  const keptEdges = edges.filter((edge) => !isMissing(edge))

  applyCyElementData(cy, keptNodes)
  applyCyElementData(cy, keptEdges)
  keptEdges.forEach((definition) => {
    const edge = cy.getElementById(idOf(definition))
    const bundled = definition.classes === BUNDLED_EDGE_CLASS
    if (edge.hasClass(BUNDLED_EDGE_CLASS) !== bundled) {
      edge.toggleClass(BUNDLED_EDGE_CLASS, bundled)
    }
  })

  if (newNodes.length > 0) cy.add(newNodes)
  if (newEdges.length > 0) cy.add(newEdges)
}
