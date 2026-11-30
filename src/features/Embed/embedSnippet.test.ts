import { describe, expect, it } from 'vitest'

import {
  CELL_VIEW_TAB_INDEX,
  readEmbedParams,
  TREE_VIEW_TAB_INDEX,
} from './embedParams'
import {
  buildEmbedIframeHtml,
  buildEmbedUrl,
  DEFAULT_EMBED_HEIGHT,
  DEFAULT_EMBED_WIDTH,
  isValidEmbedDimension,
  MAX_EMBED_SELECTED_IDS,
} from './embedSnippet'

describe('buildEmbedUrl', () => {
  it('builds a bare embed URL under root and non-root base paths', () => {
    expect(buildEmbedUrl('https://web.cytoscape.org', '/', 'net-1')).toBe(
      'https://web.cytoscape.org/embed/net-1',
    )
    expect(
      buildEmbedUrl('https://web.cytoscape.org', '/cytoscape/', 'net-1'),
    ).toBe('https://web.cytoscape.org/cytoscape/embed/net-1')
  })

  it('encodes plain network selections and reads back identically', () => {
    const url = new URL(
      buildEmbedUrl('https://web.cytoscape.org', '', 'net-1', {
        selectedNodes: ['1', '2'],
        selectedEdges: ['e1'],
        accessKey: 'secret-key',
      }),
    )
    expect(readEmbedParams(url.search)).toEqual({
      selectedNodes: ['1', '2'],
      selectedEdges: ['e1'],
      selectedSubnetworkNodes: [],
      accessKey: 'secret-key',
    })
  })

  it('encodes hierarchy subsystem, subnetwork selection, and Tree View tab', () => {
    const url = new URL(
      buildEmbedUrl('https://web.cytoscape.org', '/', 'hcx-1', {
        subsystemId: '74',
        subnetworkNodeIds: ['616', '617'],
        networkViewTab: TREE_VIEW_TAB_INDEX,
      }),
    )
    expect(readEmbedParams(url.search)).toEqual({
      selectedNodes: ['74'],
      selectedEdges: [],
      selectedSubnetworkNodes: ['616', '617'],
      networkViewTab: TREE_VIEW_TAB_INDEX,
    })
  })

  it('omits activeNetworkViewTab when set to the default Cell View', () => {
    const url = new URL(
      buildEmbedUrl('https://web.cytoscape.org', '/', 'hcx-1', {
        subsystemId: '74',
        networkViewTab: CELL_VIEW_TAB_INDEX,
      }),
    )
    expect(url.searchParams.has('activeNetworkViewTab')).toBe(false)
  })

  it('drops selections that exceed the max cap', () => {
    const tooMany = Array.from({ length: MAX_EMBED_SELECTED_IDS + 1 }, (_, i) =>
      String(i),
    )
    const url = new URL(
      buildEmbedUrl('https://web.cytoscape.org', '/', 'net-1', {
        selectedNodes: tooMany,
        selectedEdges: ['e1'],
      }),
    )
    expect(url.searchParams.has('selectednodes')).toBe(false)
    expect(url.searchParams.get('selectededges')).toBe('e1')
  })

  it('trims access keys and omits blank keys', () => {
    const withSpaces = new URL(
      buildEmbedUrl('https://web.cytoscape.org', '/', 'net-1', {
        accessKey: '  k1  ',
      }),
    )
    expect(withSpaces.searchParams.get('accesskey')).toBe('k1')

    const blank = new URL(
      buildEmbedUrl('https://web.cytoscape.org', '/', 'net-1', {
        accessKey: '   ',
      }),
    )
    expect(blank.searchParams.has('accesskey')).toBe(false)
  })
})

describe('isValidEmbedDimension', () => {
  it('accepts positive integers, px values, and percentages', () => {
    expect(isValidEmbedDimension('600')).toBe(true)
    expect(isValidEmbedDimension('800px')).toBe(true)
    expect(isValidEmbedDimension('100%')).toBe(true)
  })

  it('rejects zero, negative, empty, and non-dimension strings', () => {
    expect(isValidEmbedDimension('')).toBe(false)
    expect(isValidEmbedDimension('0')).toBe(false)
    expect(isValidEmbedDimension('-100')).toBe(false)
    expect(isValidEmbedDimension('100vh')).toBe(false)
    expect(isValidEmbedDimension('abc')).toBe(false)
  })
})

describe('buildEmbedIframeHtml', () => {
  it('builds a valid iframe snippet with defaults and escaped attributes', () => {
    const html = buildEmbedIframeHtml(
      'https://web.cytoscape.org/embed/net-1?selectednodes=1&accesskey=a&b=2',
      { title: 'My "Test" <Network>' },
    )
    expect(html).toContain(
      'src="https://web.cytoscape.org/embed/net-1?selectednodes=1&amp;accesskey=a&amp;b=2"',
    )
    expect(html).toContain(`width="${DEFAULT_EMBED_WIDTH}"`)
    expect(html).toContain(`height="${DEFAULT_EMBED_HEIGHT}"`)
    expect(html).toContain('title="My &quot;Test&quot; &lt;Network&gt;"')
  })

  it('falls back to default dimensions when inputs are invalid', () => {
    const html = buildEmbedIframeHtml('https://web.cytoscape.org/embed/net-1', {
      width: 'invalid',
      height: '0',
    })
    expect(html).toContain(`width="${DEFAULT_EMBED_WIDTH}"`)
    expect(html).toContain(`height="${DEFAULT_EMBED_HEIGHT}"`)
  })
})
