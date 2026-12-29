import type { Core } from 'cytoscape'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  StyleDependencies,
  VisualPropertyName,
  VisualStyle,
} from '../../../../models/VisualStyleModel'
import { DEFAULT_STYLE_DEPENDENCIES } from '../../../../models/VisualStyleModel/impl/styleDependenciesImpl'
import { createVisualStyle } from '../../../../models/VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '../../../../models/VisualStyleModel/impl/visualStyleImpl'
import {
  renderStylePreview,
  resetStylePreviewForTesting,
} from './renderStylePreview'

// jsdom has no canvas: a headless instance computes every element's style, and
// the picture is a stub
const { drawn, png } = vi.hoisted(() => ({
  drawn: { cy: undefined as Core | undefined },
  png: vi.fn(),
}))
vi.mock('cytoscape', async (importOriginal) => {
  const { default: cytoscape } = await importOriginal<{
    default: typeof import('cytoscape')
  }>()
  return {
    default: () => {
      const cy = cytoscape({ headless: true, styleEnabled: true })
      cy.png = png
      drawn.cy = cy
      return cy
    },
  }
})

/** The computed style of an element of the thumbnail just drawn. */
const styleOf = (id: string, property: string): string =>
  drawn.cy!.getElementById(id).style(property)

const withDefaults = (
  values: Array<[VisualPropertyName, unknown]>,
): VisualStyle =>
  values.reduce(
    (style, [name, value]) =>
      VisualStyleImpl.setDefault(style, name, value as never),
    createVisualStyle(),
  )

const on = (name: keyof StyleDependencies): StyleDependencies => ({
  ...DEFAULT_STYLE_DEPENDENCIES,
  [name]: true,
})

// #1154: a thumbnail ignored the options of its style
describe('renderStylePreview', () => {
  beforeEach(() => {
    resetStylePreviewForTesting()
    png.mockReset()
    let count = 0
    png.mockImplementation(() => `png-${++count}`)
  })

  it('draws the height for both sizes with nodeSizeLocked, and lays them out so', async () => {
    const style = withDefaults([
      [VisualPropertyName.NodeWidth, 80],
      [VisualPropertyName.NodeHeight, 30],
    ])
    const measure = () => ({
      width: styleOf('n1', 'width'),
      height: styleOf('n1', 'height'),
      spread:
        drawn.cy!.getElementById('n3').position('x') -
        drawn.cy!.getElementById('n2').position('x'),
    })
    await renderStylePreview(style, DEFAULT_STYLE_DEPENDENCIES)
    const free = measure()
    await renderStylePreview(style, on('nodeSizeLocked'))
    const locked = measure()

    expect(free).toMatchObject({ width: '80px', height: '30px' })
    expect(locked).toMatchObject({ width: '30px', height: '30px' })
    // Narrower nodes leave longer edges in the same image
    expect(locked.spread - free.spread).toBe(50)
  })

  it('draws the arrows in the edge color with arrowColorMatchesEdge', async () => {
    const style = withDefaults([
      [VisualPropertyName.EdgeLineColor, '#112233'],
      [VisualPropertyName.EdgeTargetArrowColor, '#ff0000'],
    ])
    await renderStylePreview(style, DEFAULT_STYLE_DEPENDENCIES)
    expect(styleOf('e1', 'target-arrow-color')).toBe('rgb(255,0,0)')

    await renderStylePreview(style, on('arrowColorMatchesEdge'))
    expect(styleOf('e1', 'target-arrow-color')).toBe('rgb(17,34,51)')
  })

  it('draws an image at its own size without nodeCustomGraphicsSizeSync', async () => {
    const style = withDefaults([
      [VisualPropertyName.NodeWidth, 80],
      [VisualPropertyName.NodeHeight, 80],
      [
        VisualPropertyName.NodeImageChart1,
        {
          type: 'image',
          name: 'org.cytoscape.ding.customgraphics.image.URLImageCustomGraphics',
          properties: { url: 'https://example.org/a.png' },
        },
      ],
      [VisualPropertyName.NodeImageChartSize1, 20],
    ])
    await renderStylePreview(style, DEFAULT_STYLE_DEPENDENCIES)
    const fitted = styleOf('n1', 'background-width')
    await renderStylePreview(style, {
      ...DEFAULT_STYLE_DEPENDENCIES,
      nodeCustomGraphicsSizeSync: false,
    })
    expect(styleOf('n1', 'background-width')).toBe('20px')
    expect(fitted).not.toBe('20px')
  })

  it('caches one picture per style and set of options', async () => {
    const style = createVisualStyle()
    const locked = on('nodeSizeLocked')
    const first = await renderStylePreview(style, DEFAULT_STYLE_DEPENDENCIES)
    const second = await renderStylePreview(style, locked)
    expect(second).not.toBe(first)
    // Equal values in another object, as after an undo, are the same picture
    expect(
      await renderStylePreview(style, { ...DEFAULT_STYLE_DEPENDENCIES }),
    ).toBe(first)
    expect(await renderStylePreview(style, { ...locked })).toBe(second)
    expect(png).toHaveBeenCalledTimes(2)
  })
})
