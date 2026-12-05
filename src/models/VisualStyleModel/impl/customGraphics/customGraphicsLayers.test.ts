// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { Column, ValueType } from '../../../TableModel'
import {
  AnchorType,
  CustomGraphicsNameType,
  CustomGraphicsPositionType,
  CustomGraphicsType,
} from '../../VisualPropertyValue/CustomGraphicsType'
import {
  computeNodeCustomGraphics,
  CustomGraphicSlot,
  customGraphicBox,
  NodeCustomGraphicsInput,
} from './customGraphicsLayers'

const CENTRE: CustomGraphicsPositionType = {
  JUSTIFICATION: 'center',
  MARGIN_X: 0,
  MARGIN_Y: 0,
  ENTITY_ANCHOR: 'C',
  GRAPHICS_ANCHOR: 'C',
}

const NONE: CustomGraphicsType = {
  type: 'none',
  name: CustomGraphicsNameType.None,
  properties: {},
}

const image = (url: string): CustomGraphicsType => ({
  type: 'image',
  name: CustomGraphicsNameType.Image,
  properties: { url },
})

const pie = (values: number[]): CustomGraphicsType => ({
  type: 'chart',
  name: CustomGraphicsNameType.PieChart,
  properties: { cy_values: values, cy_colors: ['#ff0000', '#00ff00'] },
})

const bar: CustomGraphicsType = {
  type: 'chart',
  name: CustomGraphicsNameType.BarChart,
  properties: { cy_values: [1, 2, 3], cy_colors: ['#0000ff'] },
}

const gradient: CustomGraphicsType = {
  type: 'chart',
  name: CustomGraphicsNameType.LinearGradient,
  properties: {
    cy_gradientColors: ['#ff0000', '#0000ff'],
    cy_gradientFractions: [0, 1],
  },
}

const slot = (
  graphic: CustomGraphicsType,
  position: Partial<CustomGraphicsPositionType> = {},
  size = 50,
): CustomGraphicSlot => ({
  graphic,
  size,
  position: { ...CENTRE, ...position },
})

const nine = (...filled: CustomGraphicSlot[]): CustomGraphicSlot[] => [
  ...filled,
  ...Array.from({ length: 9 - filled.length }, () => slot(NONE)),
]

const compute = (
  slots: CustomGraphicSlot[],
  overrides: Partial<NodeCustomGraphicsInput> = {},
) => {
  const { pairs, hiddenCharts } = computeNodeCustomGraphics({
    slots,
    width: 40,
    height: 20,
    fitted: true,
    chartsHidden: false,
    columns: [] as Column[],
    row: {} as Record<string, ValueType>,
    ...overrides,
  })
  return {
    data: Object.fromEntries(pairs) as Record<string, any>,
    hiddenCharts,
  }
}

describe('computeNodeCustomGraphics', () => {
  it('draws nothing for nine empty slots', () => {
    expect(compute(nine()).data).toEqual({})
  })

  it('stacks layers in slot order with equal-length lists', () => {
    const { data } = compute(
      nine(slot(image('https://e.com/a.png')), slot(bar), slot(gradient)),
    )
    const urls: string[] = data.backgroundImage
    expect(urls).toHaveLength(3)
    expect(urls[0]).toBe('https://e.com/a.png')
    expect(decodeURIComponent(urls[1])).toContain('<rect')
    expect(decodeURIComponent(urls[2])).toContain('linearGradient')
    ;[
      'backgroundFit',
      'backgroundImageCrossorigin',
      'backgroundImageContainment',
      'backgroundImageOpacity',
      'backgroundWidth',
      'backgroundHeight',
      'backgroundPositionX',
      'backgroundPositionY',
      'backgroundClip',
    ].forEach((key) => expect([key, data[key].length]).toEqual([key, 3]))
    expect(data.backgroundFit).toEqual(['contain', 'contain', 'contain'])
    expect(data.backgroundClip).toEqual(['node', 'node', 'node'])
    expect(data.boundsExpansion).toBeUndefined()
  })

  it('draws the first centred pie natively and later slots over it', () => {
    const { data } = compute(
      nine(
        slot(image('https://e.com/a.png')),
        slot(pie([1, 3])),
        slot(pie([2, 2])),
        slot(bar),
      ),
    )
    expect(data.pieSize).toBe('16px')
    expect(data.pie1BackgroundSize).toBe('75%')
    expect(data.pie2BackgroundSize).toBe('25%')
    // The second pie is an SVG layer, over the native one
    expect(data.backgroundImage).toHaveLength(3)
    expect(data.backgroundImageContainment).toEqual(['inside', 'over', 'over'])
  })

  it.each([
    ['no colours', []],
    ['an unparsed colour', ['notacolor', '#FF0000']],
  ])('colours a native pie as the SVG pie with %s', (_label, colors) => {
    const graphic: CustomGraphicsType = {
      type: 'chart',
      name: CustomGraphicsNameType.PieChart,
      properties: {
        cy_values: [1, 2, 3],
        cy_colors: colors,
        cy_rotation: 'CLOCKWISE',
      },
    }
    const native = compute(nine(slot(graphic))).data
    const svg = compute(
      nine(slot(graphic, { ENTITY_ANCHOR: 'N', GRAPHICS_ANCHOR: 'S' })),
    ).data
    const fills = [
      ...decodeURIComponent(svg.backgroundImage[0]).matchAll(
        /<path [^>]*fill="([^"]+)"/g,
      ),
    ].map((match) => match[1])
    expect(fills).toHaveLength(3)
    expect([
      native.pie1BackgroundColor,
      native.pie2BackgroundColor,
      native.pie3BackgroundColor,
    ]).toEqual(fills)
  })

  it('draws a pie with more than 16 slices as an SVG layer', () => {
    const slices = Array.from({ length: 26 }, (_v, at) => at + 1)
    const { data } = compute(nine(slot(pie(slices))))
    expect(data.pieSize).toBeUndefined()
    expect(data.backgroundImage).toHaveLength(1)
    expect(decodeURIComponent(data.backgroundImage[0])).toContain('<path')
  })

  it('draws an off-centre pie as an SVG layer', () => {
    const { data } = compute(
      nine(slot(pie([1, 2]), { ENTITY_ANCHOR: 'N', GRAPHICS_ANCHOR: 'S' })),
    )
    expect(data.pieSize).toBeUndefined()
    expect(data.backgroundImage).toHaveLength(1)
  })

  it('leaves out chart layers when charts are hidden, keeping images and the native pie', () => {
    const { data, hiddenCharts } = compute(
      nine(slot(pie([1, 1])), slot(bar), slot(image('https://e.com/a.png'))),
      { chartsHidden: true },
    )
    expect(hiddenCharts).toBe(1)
    expect(data.pieSize).toBe('16px')
    expect(data.backgroundImage).toEqual(['https://e.com/a.png'])
  })

  it('sizes graphics by SIZE when not fitted, and places them in px', () => {
    const { data } = compute(nine(slot(bar, {}, 30)), { fitted: false })
    expect(data.backgroundWidth).toEqual(['30px'])
    expect(data.backgroundHeight).toEqual(['30px'])
    // 30px square centred on a 40 x 20 node
    expect(data.backgroundPositionX).toEqual(['5px'])
    expect(data.backgroundPositionY).toEqual(['-5px'])
    expect(data.backgroundFit).toEqual(['none'])
    expect(data.backgroundClip).toEqual(['none'])
    expect(data.boundsExpansion).toBe('5px')
  })

  it('skips a slot whose SIZE is not above 0 when not fitted', () => {
    const { data } = compute(nine(slot(bar, {}, 0)), { fitted: false })
    expect(data).toEqual({})
  })

  it('applies MARGIN_X and MARGIN_Y and expands bounds for the overhang', () => {
    const { data } = compute(
      nine(slot(image('https://e.com/a.png'), { MARGIN_X: 10, MARGIN_Y: -4 })),
    )
    expect(data.backgroundPositionX).toEqual(['10px'])
    expect(data.backgroundPositionY).toEqual(['-4px'])
    expect(data.boundsExpansion).toBe('10px')
  })

  // Desktop 3.10.5 draws gradients centred whatever the Position, and sized
  // by SIZE (render-parity fixture `gradient-positions`).
  const offCentre: Partial<CustomGraphicsPositionType> = {
    ENTITY_ANCHOR: 'NE',
    GRAPHICS_ANCHOR: 'SW',
    MARGIN_X: 10,
    MARGIN_Y: -4,
  }
  const radial: CustomGraphicsType = {
    ...gradient,
    name: CustomGraphicsNameType.RadialGradient,
  }

  it.each([gradient, radial])(
    'fits a $name to the node whatever its Position',
    (graphic) => {
      const { data } = compute(nine(slot(graphic, offCentre)))
      expect(data.backgroundFit).toEqual(['contain'])
      expect(data.backgroundClip).toEqual(['node'])
      expect(data.backgroundPositionX).toEqual(['50%'])
      expect(data.backgroundPositionY).toEqual(['50%'])
      expect(data.boundsExpansion).toBeUndefined()
    },
  )

  it.each([gradient, radial])(
    'centres a $name of SIZE on the node whatever its Position',
    (graphic) => {
      const { data } = compute(nine(slot(graphic, offCentre, 30)), {
        fitted: false,
      })
      expect(data.backgroundWidth).toEqual(['30px'])
      expect(data.backgroundHeight).toEqual(['30px'])
      expect(data.backgroundPositionX).toEqual(['5px'])
      expect(data.backgroundPositionY).toEqual(['-5px'])
      expect(data.boundsExpansion).toBe('5px')
    },
  )
})

describe('computeNodeCustomGraphics with no properties', () => {
  const bare = (
    type: string,
    name: string,
    properties?: unknown,
  ): CustomGraphicsType =>
    ({ type, name, ...(properties === undefined ? {} : { properties }) }) as any

  it.each([
    ['BarChart', bare('chart', CustomGraphicsNameType.BarChart)],
    ['PieChart', bare('chart', CustomGraphicsNameType.PieChart)],
    ['image', bare('image', CustomGraphicsNameType.Image)],
    ['LinearGradient', bare('chart', CustomGraphicsNameType.LinearGradient)],
    ['BarChart, null', bare('chart', CustomGraphicsNameType.BarChart, null)],
    ['image, string', bare('image', CustomGraphicsNameType.Image, 'x')],
  ])('%s draws without throwing', (_label, graphic) => {
    expect(() => compute(nine(slot(graphic)))).not.toThrow()
    expect(() =>
      compute(nine(slot(graphic, { ENTITY_ANCHOR: 'NW' })), { fitted: false }),
    ).not.toThrow()
  })

  it('an image with no properties draws no layer', () => {
    const { data } = compute(
      nine(slot(bare('image', CustomGraphicsNameType.Image))),
    )
    expect(data['background-image']).toBeUndefined()
  })
})

describe('customGraphicBox', () => {
  // Desktop: the GRAPHICS_ANCHOR displacement scales with the node, the
  // ENTITY_ANCHOR displacement with the graphic.
  const cases: Array<[AnchorType, AnchorType, number, number]> = [
    ['C', 'C', 0, 0],
    ['N', 'N', 0, 0],
    ['N', 'S', 0, -20],
    ['S', 'N', 0, 20],
    ['E', 'W', 30, 0],
    ['W', 'E', -30, 0],
    ['NW', 'SE', -30, -20],
    ['SE', 'NW', 30, 20],
    ['SW', 'NE', -30, 20],
    ['NE', 'SW', 30, -20],
  ]
  it.each(cases)(
    'places entity %s on graphic %s at (%d, %d)',
    (entity, graphic, x, y) => {
      const box = customGraphicBox(
        slot(NONE, { ENTITY_ANCHOR: entity, GRAPHICS_ANCHOR: graphic }, 20),
        false,
        40,
        20,
      )
      expect(box.x + 0).toBe(x)
      expect(box.y + 0).toBe(y)
      expect([box.width, box.height]).toEqual([20, 20])
    },
  )
})
