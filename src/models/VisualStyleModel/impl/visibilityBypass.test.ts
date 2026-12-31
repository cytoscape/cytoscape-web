// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  EdgeVisualPropertyName,
  NodeVisualPropertyName,
} from '../VisualPropertyName'
import { VisibilityType } from '../VisualPropertyValue/VisibilityType'
import { VisualStyle } from '../VisualStyle'
import { countHiddenElements, hasHiddenElements } from './visibilityBypass'
import { createVisualStyle } from './visualStyleFnImpl'
import { setBypass } from './visualStyleImpl'

const withBypass = (
  style: VisualStyle,
  vpName:
    | typeof NodeVisualPropertyName.NodeVisibility
    | typeof EdgeVisualPropertyName.EdgeVisibility,
  ids: string[],
  value: VisibilityType,
): VisualStyle => setBypass(style, vpName, ids, value)

describe('hasHiddenElements', () => {
  it('is false for a style without visibility bypasses', () => {
    expect(hasHiddenElements(createVisualStyle())).toBe(false)
  })

  it('is true when a node or an edge bypass hides an element', () => {
    expect(
      hasHiddenElements(
        withBypass(
          createVisualStyle(),
          NodeVisualPropertyName.NodeVisibility,
          ['n1'],
          VisibilityType.None,
        ),
      ),
    ).toBe(true)
    expect(
      hasHiddenElements(
        withBypass(
          createVisualStyle(),
          EdgeVisualPropertyName.EdgeVisibility,
          ['e1'],
          VisibilityType.None,
        ),
      ),
    ).toBe(true)
  })

  it('ignores bypasses that keep an element visible', () => {
    // The Hierarchy Viewer filter writes "element" for the rows it keeps
    expect(
      hasHiddenElements(
        withBypass(
          createVisualStyle(),
          NodeVisualPropertyName.NodeVisibility,
          ['n1', 'n2'],
          VisibilityType.Element,
        ),
      ),
    ).toBe(false)
  })

  it('ignores a hidden default, which removing bypasses cannot show', () => {
    const style = createVisualStyle()
    const hiddenByDefault: VisualStyle = {
      ...style,
      [NodeVisualPropertyName.NodeVisibility]: {
        ...style[NodeVisualPropertyName.NodeVisibility],
        defaultValue: VisibilityType.None,
      },
    }
    expect(hasHiddenElements(hiddenByDefault)).toBe(false)
  })
})

describe('countHiddenElements', () => {
  const { NodeVisibility } = NodeVisualPropertyName
  const { EdgeVisibility } = EdgeVisualPropertyName
  // n1 -e1-> n2 -e2-> n3, n3 -e3-> n3
  const network = {
    nodes: [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }],
    edges: [
      { id: 'e1', s: 'n1', t: 'n2' },
      { id: 'e2', s: 'n2', t: 'n3' },
      { id: 'e3', s: 'n3', t: 'n3' },
    ],
  }
  const count = (style: VisualStyle) =>
    countHiddenElements(style, network.nodes, network.edges)

  it('counts nothing without a hiding bypass', () => {
    expect(count(createVisualStyle())).toEqual({ nodes: 0, edges: 0 })
    expect(
      count(
        withBypass(
          createVisualStyle(),
          NodeVisibility,
          ['n1'],
          VisibilityType.Element,
        ),
      ),
    ).toEqual({ nodes: 0, edges: 0 })
  })

  it('counts edges hidden by their own bypass', () => {
    expect(
      count(
        withBypass(
          createVisualStyle(),
          EdgeVisibility,
          ['e1'],
          VisibilityType.None,
        ),
      ),
    ).toEqual({ nodes: 0, edges: 1 })
  })

  it('counts the edges of a hidden node, which are not drawn, once', () => {
    // A filter about nodes only writes no edge bypass
    const nodeOnly = withBypass(
      createVisualStyle(),
      NodeVisibility,
      ['n2'],
      VisibilityType.None,
    )
    expect(count(nodeOnly)).toEqual({ nodes: 1, edges: 2 })
    // Hide Selected hides the edges too
    expect(
      count(
        withBypass(nodeOnly, EdgeVisibility, ['e1', 'e2'], VisibilityType.None),
      ),
    ).toEqual({ nodes: 1, edges: 2 })
  })

  it('ignores bypasses of elements the network does not have', () => {
    expect(
      count(
        withBypass(
          createVisualStyle(),
          NodeVisibility,
          ['gone'],
          VisibilityType.None,
        ),
      ),
    ).toEqual({ nodes: 0, edges: 0 })
  })
})
