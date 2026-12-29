/**
 * The options of a shared style that change how it draws but are not visual
 * properties (#1155): Cytoscape Desktop's style dependencies. They belong to
 * the style, so every network that uses it draws with them, and a style's
 * thumbnail shows them.
 *
 * The names are those of the CX2 `visualEditorProperties` aspect.
 */
export interface StyleDependencies {
  /** Lock node width and height: the height is used for both. */
  readonly nodeSizeLocked: boolean
  /** Edge color to arrows: arrows take the color of their edge. */
  readonly arrowColorMatchesEdge: boolean
  /**
   * Scale custom graphics with the node size (Desktop's "Lock Size to Node",
   * `NODE_CUSTOMGRAPHICS_SIZE_SYNC`).
   */
  readonly nodeCustomGraphicsSizeSync: boolean
}

export type StyleDependencyName = keyof StyleDependencies
