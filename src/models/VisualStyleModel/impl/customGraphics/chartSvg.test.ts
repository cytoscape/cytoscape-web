// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  boxStats,
  type CustomGraphicValue,
  customGraphicSvg,
  customGraphicSvgUrl,
  svgDataUrl,
} from './chartSvg'

const graphic = (
  name: string,
  properties: Record<string, unknown> = {},
): CustomGraphicValue => ({
  type: 'chart',
  name: `org.cytoscape.${name}`,
  properties,
})

const count = (svg: string | undefined, pattern: RegExp): number =>
  svg?.match(new RegExp(pattern.source, 'g'))?.length ?? 0

const attribute = (element: string, name: string): number =>
  Number(new RegExp(` ${name}="([^"]+)"`).exec(element)?.[1])

/** Every number in the markup has at most 2 decimals. */
const expectRounded = (svg: string | undefined): void => {
  expect(svg).toBeDefined()
  expect(svg).not.toMatch(/\d\.\d{3,}/)
}

const expectDocument = (
  svg: string | undefined,
  width: number,
  height: number,
): void => {
  expect(svg).toMatch(
    new RegExp(
      `^<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">.*</svg>$`,
    ),
  )
  expectRounded(svg)
}

describe('customGraphicSvg', () => {
  it('returns undefined for a size that is not positive', () => {
    const pie = graphic('PieChart')
    expect(customGraphicSvg(pie, [[1, 2]], 0, 10)).toBeUndefined()
    expect(customGraphicSvg(pie, [[1, 2]], 10, Number.NaN)).toBeUndefined()
  })

  it('returns undefined for an image or unknown graphic', () => {
    expect(
      customGraphicSvg(
        {
          type: 'image',
          name: 'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
          properties: {},
        },
        [[1]],
        10,
        10,
      ),
    ).toBeUndefined()
    expect(customGraphicSvg(graphic('Unknown'), [[1]], 10, 10)).toBeUndefined()
  })
})

describe('PieChart', () => {
  it('draws 26 slices, beyond the native 16 (#589)', () => {
    const values = Array.from({ length: 26 }, (_v, at) => at + 1)
    const svg = customGraphicSvg(graphic('PieChart'), [values], 60, 60)
    expectDocument(svg, 60, 60)
    expect(count(svg, /<path /)).toBe(26)
  })

  it('counts NaN and negative values as 0', () => {
    const svg = customGraphicSvg(
      graphic('PieChart', { cy_colors: ['#ff0000', '#00ff00'] }),
      [[1, -5, Number.NaN, 1]],
      40,
      40,
    )
    expect(count(svg, /<path /)).toBe(2)
  })

  it('draws equal slices when every value is 0', () => {
    const svg = customGraphicSvg(graphic('PieChart'), [[0, 0, 0]], 40, 40)
    expect(count(svg, /<path /)).toBe(3)
  })

  it('draws a single value as a full circle', () => {
    const svg = customGraphicSvg(graphic('PieChart'), [[5]], 40, 40)
    expect(count(svg, /<path /)).toBe(1)
    expect(count(svg, /A18 18 0 1 0/)).toBe(2)
  })

  it('reads borders, start angle and rotation', () => {
    const base = { cy_borderWidth: 2, cy_borderColor: 'red' }
    const svg = customGraphicSvg(graphic('PieChart', base), [[1, 1]], 40, 40)
    expect(svg).toContain('stroke="#ff0000" stroke-width="1"')
    // Anticlockwise from 3 o'clock: the first slice ends at 9 o'clock,
    // through the top.
    expect(svg).toContain('M20 20L38 20A18 18 0 0 0 2 20Z')
    const turned = customGraphicSvg(
      graphic('PieChart', { ...base, cy_startAngle: 90 }),
      [[1, 1]],
      40,
      40,
    )
    expect(turned).toContain('M20 20L20 2A18 18 0 0 0 20 38Z')
    const clockwise = customGraphicSvg(
      graphic('PieChart', { ...base, cy_rotation: 'CLOCKWISE' }),
      [[1, 3]],
      40,
      40,
    )
    expect(clockwise).toContain('M20 20L38 20A18 18 0 0 1 20 38Z')
  })

  it('omits the border at width 0', () => {
    const svg = customGraphicSvg(
      graphic('PieChart', { cy_borderWidth: 0 }),
      [[1, 2]],
      40,
      40,
    )
    expect(svg).not.toContain('stroke=')
  })
})

describe('RingChart', () => {
  it('defaults cy_holeSize to 0.4', () => {
    const values = [[1, 2, 3]]
    const ring = customGraphicSvg(graphic('RingChart'), values, 50, 50)
    const explicit = customGraphicSvg(
      graphic('RingChart', { cy_holeSize: 0.4 }),
      values,
      50,
      50,
    )
    expectDocument(ring, 50, 50)
    expect(ring).toBe(explicit)
    // Inner radius 0.4 × 23.
    expect(ring).toContain('A9.2 9.2')
    expect(ring).not.toBe(customGraphicSvg(graphic('PieChart'), values, 50, 50))
  })
})

describe('BarChart', () => {
  const rects = (svg: string | undefined): string[] =>
    svg?.match(/<rect [^>]*\/>/g) ?? []

  it('draws GROUPED bars, one per value of a single series', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', { cy_colors: ['#ff0000', '#00ff00', '#0000ff'] }),
      [[1, 2, 3]],
      60,
      40,
    )
    expectDocument(svg, 60, 40)
    const bars = rects(svg)
    expect(bars).toHaveLength(3)
    expect(bars[0]).toContain('fill="#ff0000"')
    expect(bars[2]).toContain('fill="#0000ff"')
    // Vertical: taller bars for larger values.
    expect(attribute(bars[2], 'height')).toBeGreaterThan(
      attribute(bars[0], 'height'),
    )
  })

  it('STACKED puts each series in one column', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', { cy_type: 'STACKED', cy_orientation: 'VERTICAL' }),
      [[1, 2]],
      40,
      40,
    )
    const bars = rects(svg)
    expect(bars).toHaveLength(2)
    expect(attribute(bars[0], 'x')).toBe(attribute(bars[1], 'x'))
    // The second bar sits on the first.
    expect(attribute(bars[1], 'y') + attribute(bars[1], 'height')).toBeCloseTo(
      attribute(bars[0], 'y'),
      1,
    )
  })

  it('HEAT_STRIPS colours by the scale down–zero–up', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', {
        cy_type: 'HEAT_STRIPS',
        cy_colors: ['#ff0000', '#ffffff', '#0000ff'],
        cy_range: [-2, 2],
      }),
      [[2, 0, -2]],
      40,
      40,
    )
    const bars = rects(svg)
    expect(bars[0]).toContain('fill="#ff0000"')
    expect(bars[1]).toContain('fill="#ffffff"')
    expect(bars[2]).toContain('fill="#0000ff"')
  })

  it.each([
    ['equal values', [[5, 5]], {}],
    ['all zero', [[0, 0]], {}],
    ['a zero-length cy_range', [[0, 1]], { cy_range: [0, 0] }],
  ])('HEAT_STRIPS keeps the up colour on %s', (_name, values, properties) => {
    const svg = customGraphicSvg(
      graphic('BarChart', {
        cy_type: 'HEAT_STRIPS',
        cy_colors: ['#ff0000', '#ffffff', '#0000ff'],
        ...properties,
      }),
      values,
      40,
      40,
    )
    const bars = rects(svg)
    expect(bars).toHaveLength(2)
    for (const bar of bars) {
      expect(bar).toContain('fill="#ff0000"')
    }
    expect(svg).not.toMatch(/NaN|Infinity/)
  })

  it('UP_DOWN colours by sign', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', {
        cy_type: 'UP_DOWN',
        cy_colors: ['#00ff00', '#ff0000'],
      }),
      [[3, -1]],
      40,
      40,
    )
    const bars = rects(svg)
    expect(bars[0]).toContain('fill="#00ff00"')
    expect(bars[1]).toContain('fill="#ff0000"')
  })

  it('HORIZONTAL lays bars along x', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', { cy_orientation: 'HORIZONTAL' }),
      [[1, 4]],
      40,
      40,
    )
    const bars = rects(svg)
    expect(attribute(bars[1], 'width')).toBeGreaterThan(
      attribute(bars[0], 'width'),
    )
    expect(attribute(bars[0], 'height')).toBe(attribute(bars[1], 'height'))
  })

  it('draws axes and the dashed zero baseline', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', {
        cy_showDomainAxis: true,
        cy_showRangeAxis: true,
        cy_showRangeZeroBaseline: true,
      }),
      [[2, -2]],
      40,
      40,
    )
    expect(count(svg, /<line /)).toBe(3)
    expect(count(svg, /stroke-dasharray/)).toBe(1)
  })

  it('clamps values outside cy_range to the node', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', { cy_range: [0, 1], cy_orientation: 'VERTICAL' }),
      [[100]],
      40,
      40,
    )
    const [bar] = rects(svg)
    expect(attribute(bar, 'y')).toBe(0)
    expect(attribute(bar, 'height')).toBe(40)
  })

  it('skips NaN bars and keeps the range finite', () => {
    const svg = customGraphicSvg(
      graphic('BarChart'),
      [[1, Number.NaN, 2]],
      40,
      40,
    )
    expect(rects(svg)).toHaveLength(2)
    expect(svg).not.toContain('NaN')
  })
})

describe('BoxChart', () => {
  it('computes JFreeChart 1.0.13 quartiles and outliers', () => {
    const stats = boxStats([9, 1, 2, 3, 4, 5, 6, 7, 8, Number.NaN])
    expect(stats).toMatchObject({ median: 5, q1: 3, q3: 7 })
    const even = boxStats([1, 2, 3, 4])
    expect(even).toMatchObject({ median: 2.5, q1: 1.5, q3: 3.5 })
    const outlying = boxStats([1, 2, 3, 4, 5, 6, 7, 8, 9, 20])
    expect(outlying?.outliers).toEqual([20])
    expect(outlying?.maxRegular).toBe(9)
    expect(boxStats([Number.NaN])).toBeUndefined()
  })

  it('draws one box per series with whiskers, median and outliers', () => {
    const svg = customGraphicSvg(
      graphic('BoxChart', { cy_colors: ['#ff0000', '#0000ff'] }),
      [
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 17],
        [2, 3, 4],
      ],
      60,
      60,
    )
    expectDocument(svg, 60, 60)
    expect(count(svg, /<rect /)).toBe(2)
    expect(count(svg, /<line /)).toBe(10)
    expect(count(svg, /<circle /)).toBe(1)
    expect(svg).toContain('fill="#ff0000"')
  })
})

describe('HeatMapChart', () => {
  it('colours blocks from 4 colours and clips to the data area', () => {
    const svg = customGraphicSvg(
      graphic('HeatMapChart', {
        cy_colors: ['#ff0000', '#ffffff', '#0000ff', '#00ff00'],
        cy_range: [-1, 1],
      }),
      [
        [1, Number.NaN],
        [-1, 0],
      ],
      40,
      40,
    )
    expectDocument(svg, 40, 40)
    expect(svg).toContain(
      '<clipPath id="a"><rect x="1" y="1" width="38" height="38"/></clipPath>',
    )
    expect(count(svg, /<rect [^>]*fill=/)).toBe(4)
    expect(svg).toContain('fill="#ff0000"')
    expect(svg).toContain('fill="#0000ff"')
    expect(svg).toContain('fill="#ffffff"')
    expect(svg).toContain('fill="#00ff00"')
  })
})

describe('LineChart', () => {
  it('breaks a line at NaN', () => {
    const svg = customGraphicSvg(
      graphic('LineChart', { cy_colors: ['#ff0000'] }),
      [[1, Number.NaN, 2, 3]],
      40,
      40,
    )
    expectDocument(svg, 40, 40)
    expect(count(svg, /<line /)).toBe(1)
  })

  it('scales cy_range by 1.1', () => {
    const svg = customGraphicSvg(
      graphic('LineChart', { cy_colors: ['#ff0000'], cy_range: [0, 10] }),
      [[0, 10]],
      100,
      100,
    )
    // y1 − 10 / 11 × (y1 − y0), data area 0.5 to 99.5.
    expect(svg).toMatch(/y1="99.5" x2="[^"]+" y2="9.5"/)
  })
})

describe('LinearGradient', () => {
  const stops = {
    cy_gradientColors: ['#ff0000', 'blue'],
    cy_gradientFractions: [0, 1],
  }

  it('draws the gradient at an arbitrary angle', () => {
    const svg = customGraphicSvg(
      graphic('LinearGradient', { ...stops, cy_angle: 30 }),
      [],
      40,
      20,
    )
    expectDocument(svg, 40, 20)
    // Half length |20 cos 30°| + |10 sin 30°| = 22.32.
    expect(svg).toContain(
      '<linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0.67" y1="21.16" x2="39.33" y2="-1.16">',
    )
    expect(svg).toContain('<stop offset="0" stop-color="#ff0000"/>')
    expect(svg).toContain('<stop offset="1" stop-color="#0000ff"/>')
    expect(svg).toContain('<rect width="40" height="20" fill="url(#g)"/>')
  })

  it('defaults to left to right', () => {
    const svg = customGraphicSvg(graphic('LinearGradient', stops), [], 40, 20)
    expect(svg).toContain('x1="0" y1="10" x2="40" y2="10"')
  })

  it('clamps fractions and draws more than two stops', () => {
    const svg = customGraphicSvg(
      graphic('LinearGradient', {
        cy_gradientColors: ['red', 'white', 'blue'],
        cy_gradientFractions: [-1, 0.5, 2],
      }),
      [],
      10,
      10,
    )
    expect(count(svg, /<stop /)).toBe(3)
    expect(svg).toContain('offset="0"')
    expect(svg).toContain('offset="1"')
  })

  it('draws nothing for mismatched or unparsed stops', () => {
    expect(
      customGraphicSvg(
        graphic('LinearGradient', {
          cy_gradientColors: ['red'],
          cy_gradientFractions: [0, 1],
        }),
        [],
        10,
        10,
      ),
    ).toBeUndefined()
    expect(
      customGraphicSvg(
        graphic('LinearGradient', {
          cy_gradientColors: ['red', 'nope'],
          cy_gradientFractions: [0, 1],
        }),
        [],
        10,
        10,
      ),
    ).toBeUndefined()
  })
})

describe('RadialGradient', () => {
  const stops = {
    cy_gradientColors: ['#ffffff', '#000000'],
    cy_gradientFractions: [0, 1],
  }

  it('reads cy_center and cy_radius', () => {
    const svg = customGraphicSvg(
      graphic('RadialGradient', {
        ...stops,
        cy_center: { x: 0.25, y: 0.75 },
        cy_radius: 0.5,
      }),
      [],
      40,
      20,
    )
    expectDocument(svg, 40, 20)
    expect(svg).toContain(
      '<radialGradient id="g" gradientUnits="userSpaceOnUse" cx="10" cy="15" r="10">',
    )
  })

  it('defaults to the centre, radius 1', () => {
    const svg = customGraphicSvg(graphic('RadialGradient', stops), [], 40, 20)
    expect(svg).toContain('cx="20" cy="10" r="20"')
  })
})

describe('chart labels', () => {
  const texts = (svg: string | undefined): string[] =>
    [...(svg ?? '').matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map(
      (match) => match[1],
    )
  const textElement = (svg: string | undefined, label: string): string =>
    new RegExp(`<text [^>]*>${label}</text>`).exec(svg ?? '')?.[0] ?? ''

  it('draws no text when no labels are set', () => {
    const quiet = {
      cy_colors: ['#ff0000'],
      cy_itemLabelFontSize: 4,
      cy_domainLabelPosition: 'DOWN_45',
    }
    for (const name of ['BarChart', 'BoxChart', 'LineChart']) {
      const svg = customGraphicSvg(graphic(name, quiet), [[1, 2]], 40, 40)
      expect(svg).not.toContain('<text')
      expect(svg).toBe(
        customGraphicSvg(
          graphic(name, { cy_colors: ['#ff0000'] }),
          [[1, 2]],
          40,
          40,
        ),
      )
    }
  })

  it('Bar draws item labels from cy_itemLabels at cy_itemLabelFontSize', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', {
        cy_showItemLabels: true,
        cy_itemLabels: ['a', 'b'],
        cy_itemLabelFontSize: 4,
      }),
      [[1, 2]],
      40,
      40,
    )
    expectDocument(svg, 40, 40)
    expect(texts(svg)).toEqual(['a', 'b'])
    const a = textElement(svg, 'a')
    expect(attribute(a, 'font-size')).toBe(2)
    // Centred in a vertical bar, turned to read upward.
    expect(a).toContain('text-anchor="middle"')
    expect(a).toMatch(/transform="rotate\(-90 /)
  })

  it('Bar falls back to the value when no label is given', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', { cy_showItemLabels: true }),
      [[1.23456, 2, -3]],
      40,
      40,
    )
    expect(texts(svg)).toEqual(['1.235', '2', '-3'])
  })

  it('column labels passed by the caller replace cy_itemLabels', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', { cy_showItemLabels: true, cy_itemLabels: ['a'] }),
      [[1, 2]],
      40,
      40,
      { itemLabels: ['x', 'y'] },
    )
    expect(texts(svg)).toEqual(['x', 'y'])
  })

  it('hides item labels unless cy_showItemLabels is true', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', { cy_itemLabels: ['a', 'b'] }),
      [[1, 2]],
      40,
      40,
    )
    expect(svg).not.toContain('<text')
  })

  it('escapes label text for SVG and keeps the data URL free of white space', () => {
    const properties = {
      cy_showItemLabels: true,
      cy_itemLabels: ['<a & "b">', "it's here"],
    }
    const svg = customGraphicSvg(
      graphic('BarChart', properties),
      [[1, 2]],
      40,
      40,
    )
    expect(texts(svg)).toEqual([
      '&lt;a &amp; &quot;b&quot;&gt;',
      'it&apos;s here',
    ])
    const url = customGraphicSvgUrl(
      graphic('BarChart', properties),
      [[1, 2]],
      40,
      40,
    )
    expect(url).not.toMatch(/\s/)
  })

  it.each([
    ['STANDARD', undefined, 'middle'],
    ['UP_45', -45, 'start'],
    ['DOWN_45', 45, 'end'],
    ['UP_90', -90, 'start'],
    ['DOWN_90', 90, 'end'],
  ])('Bar draws domain labels at %s', (position, angle, anchor) => {
    const svg = customGraphicSvg(
      graphic('BarChart', {
        cy_showDomainAxis: true,
        cy_domainLabels: ['g1', 'g2'],
        cy_domainLabelPosition: position,
        cy_axisLabelFontSize: 4,
      }),
      [[1, 2]],
      40,
      40,
    )
    expectDocument(svg, 40, 40)
    expect(texts(svg)).toEqual(['g1', 'g2'])
    const g1 = textElement(svg, 'g1')
    expect(attribute(g1, 'font-size')).toBe(2)
    expect(g1).toContain(`text-anchor="${anchor}"`)
    if (angle === undefined) {
      expect(g1).not.toContain('transform')
    } else {
      expect(g1).toMatch(new RegExp(`transform="rotate\\(${angle} `))
    }
    // The first category's centre, inside the node's bottom edge.
    expect(attribute(g1, 'x')).toBeLessThan(20)
    expect(attribute(g1, 'y')).toBeLessThanOrEqual(40)
  })

  it('domain labels from the caller replace cy_domainLabels', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', {
        cy_showDomainAxis: true,
        cy_domainLabels: ['g1', 'g2'],
      }),
      [[1, 2]],
      40,
      40,
      { domainLabels: ['c1', 'c2'] },
    )
    expect(texts(svg)).toEqual(['c1', 'c2'])
  })

  it('hides domain labels unless the domain axis is shown', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', { cy_domainLabels: ['g1', 'g2'] }),
      [[1, 2]],
      40,
      40,
    )
    expect(svg).not.toContain('<text')
  })

  it('Bar draws range tick labels in the axis colour', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', {
        cy_showRangeAxis: true,
        cy_range: [0, 10],
        cy_axisLabelFontSize: 10,
        cy_axisColor: '#00ff00',
      }),
      [[1, 2]],
      40,
      40,
    )
    expectDocument(svg, 40, 40)
    expect(texts(svg)).toEqual(['0', '2', '4', '6', '8', '10'])
    const two = textElement(svg, '2')
    expect(two).toContain('fill="#00ff00"')
    expect(two).toContain('text-anchor="start"')
    // 2 of 0 to 10 on a 40px range axis that runs up the node.
    expect(attribute(two, 'y')).toBe(32)
  })

  it('a horizontal Bar draws range tick labels along the bottom', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', {
        cy_orientation: 'HORIZONTAL',
        cy_showRangeAxis: true,
        cy_range: [0, 10],
        cy_axisLabelFontSize: 10,
      }),
      [[1, 2]],
      100,
      40,
    )
    const five = textElement(svg, '5')
    expect(five).toContain('text-anchor="middle"')
    expect(attribute(five, 'x')).toBe(50)
  })

  it('Box draws range tick labels but no item or domain labels', () => {
    const svg = customGraphicSvg(
      graphic('BoxChart', {
        cy_showRangeAxis: true,
        cy_showDomainAxis: true,
        cy_showItemLabels: true,
        cy_itemLabels: ['a'],
        cy_domainLabels: ['g1'],
        cy_range: [0, 10],
        cy_axisLabelFontSize: 10,
      }),
      [[1, 2, 3, 4]],
      40,
      40,
    )
    expectDocument(svg, 40, 40)
    expect(texts(svg)).toEqual(['0', '2', '4', '6', '8', '10'])
  })

  it('Line draws item labels above each point and domain labels', () => {
    const svg = customGraphicSvg(
      graphic('LineChart', {
        cy_showItemLabels: true,
        cy_showDomainAxis: true,
        cy_domainLabels: ['g1', 'g2'],
        cy_domainLabelPosition: 'UP_90',
      }),
      [[1, 2]],
      40,
      40,
    )
    expectDocument(svg, 40, 40)
    expect(texts(svg)).toEqual(['g1', 'g2', '1', '2'])
    const g2 = textElement(svg, 'g2')
    expect(g2).toMatch(/transform="rotate\(-90 /)
    const two = textElement(svg, '2')
    expect(two).toContain('text-anchor="middle"')
    // Value 2 is the top of the range: the label sits at the data area top.
    expect(attribute(two, 'y')).toBeLessThanOrEqual(0.5)
  })

  it('Line draws range tick labels on the left', () => {
    const svg = customGraphicSvg(
      graphic('LineChart', {
        cy_showRangeAxis: true,
        cy_range: [0, 10],
        cy_axisLabelFontSize: 10,
      }),
      [[1, 2]],
      40,
      40,
    )
    // `cy_range` times 1.1 is 0 to 11; on a 39px axis a unit of 2 is too
    // close, so the unit is 2.5, one decimal as JFreeChart formats it.
    expect(texts(svg)).toEqual(['0.0', '2.5', '5.0', '7.5', '10.0'])
    expect(textElement(svg, '5\\.0')).toContain('text-anchor="start"')
  })

  // Intl.NumberFormat throws a RangeError past 100 fraction digits
  // (20 in older engines). Ticks never ask for more than 20.
  it.each([
    ['BarChart', {}, [[1e-105, 2e-105]]],
    ['BoxChart', {}, [[1e-105, 2e-105]]],
    ['LineChart', {}, [[1e-105, 2e-105]]],
    ['BarChart', { cy_orientation: 'HORIZONTAL' }, [[1e-100, 2e-100]]],
  ])('%s draws range ticks for a tiny range %j', (name, extra, values) => {
    const svg = customGraphicSvg(
      graphic(name, { cy_showRangeAxis: true, ...extra }),
      values,
      40,
      40,
    )
    const ticks = texts(svg)
    expect(ticks.length).toBeGreaterThan(1)
    for (const tick of ticks) {
      expect(tick).not.toMatch(/\.\d{21,}/)
    }
    expect(new Set(ticks).size).toBe(ticks.length)
  })

  it('Bar reads ticks past 20 decimals in exponent notation', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', { cy_showRangeAxis: true }),
      [[1e-105, 2e-105]],
      40,
      40,
    )
    const ticks = texts(svg)
    expect(ticks.slice(0, 4)).toEqual(['-2E-106', '0E0', '2E-106', '4E-106'])
    expect(ticks).toContain('1.2E-105')
  })

  it('exponent ticks keep the mantissa digits the unit needs', () => {
    const svg = customGraphicSvg(
      graphic('BarChart', {
        cy_showRangeAxis: true,
        cy_range: [1e-30, 1.1e-30],
        cy_axisLabelFontSize: 10,
      }),
      [[1.05e-30]],
      40,
      40,
    )
    expect(texts(svg)).toEqual(['1E-30', '1.1E-30'])
  })

  it.each([
    [{ cy_orientation: 'HORIZONTAL' }, [[0, Number.MIN_VALUE]]],
    [
      { cy_orientation: 'HORIZONTAL' },
      [[Number.MIN_VALUE, 2 * Number.MIN_VALUE]],
    ],
    [{ cy_orientation: 'HORIZONTAL', cy_range: [0, 1e-321] }, [[0]]],
    [{ cy_type: 'HEAT_STRIPS' }, [[0, 1e-321]]],
  ])('does not throw on a denormal value span %#', (properties, values) => {
    const svg = customGraphicSvg(
      graphic('BarChart', { cy_showRangeAxis: true, ...properties }),
      values,
      40,
      40,
    )
    expect(typeof svg).toBe('string')
    for (const tick of texts(svg)) {
      expect(tick).not.toMatch(/NaN|Infinity/)
    }
  })

  it.each([
    ['BarChart', { cy_type: 'HEAT_STRIPS', cy_globalRange: false }, [[3, 3]]],
    ['BarChart', { cy_type: 'HEAT_STRIPS', cy_range: [0, 0] }, [[0, 1]]],
    ['BarChart', { cy_range: [0, 0] }, [[0, 1]]],
    ['BarChart', { cy_range: [2, 2], cy_type: 'STACKED' }, [[1], [3]]],
    ['BoxChart', { cy_range: [0, 0] }, [[0, 1, 2]]],
  ])(
    'a zero-length range draws finite shapes %#',
    (name, properties, values) => {
      const svg = customGraphicSvg(
        graphic(name, { cy_showRangeAxis: true, ...properties }),
        values,
        40,
        40,
      )
      expect(svg).toBeDefined()
      expect(svg).toMatch(/<rect /)
      expect(svg).not.toMatch(/NaN|Infinity/)
    },
  )
})

describe('data URLs', () => {
  it('holds no white space', () => {
    const svg = customGraphicSvg(
      graphic('PieChart'),
      [[1, 2, 3]],
      40,
      40,
    ) as string
    const url = svgDataUrl(svg)
    expect(url.startsWith('data:image/svg+xml,')).toBe(true)
    expect(url).not.toMatch(/\s/)
    expect(decodeURIComponent(url.slice('data:image/svg+xml,'.length))).toBe(
      svg,
    )
  })

  it('customGraphicSvgUrl encodes or returns undefined', () => {
    const url = customGraphicSvgUrl(
      graphic('LinearGradient', {
        cy_gradientColors: ['red', 'blue'],
        cy_gradientFractions: [0, 1],
      }),
      [],
      20,
      20,
    )
    expect(url).toMatch(/^data:image\/svg\+xml,%3Csvg/)
    expect(url).not.toMatch(/\s/)
    expect(customGraphicSvgUrl(graphic('PieChart'), [], 20, 20)).toBe(undefined)
  })

  it('gives equal text for equal geometry', () => {
    const a = customGraphicSvg(graphic('PieChart'), [[1, 2]], 40.001, 40)
    const b = customGraphicSvg(graphic('PieChart'), [[1, 2]], 40.002, 40)
    expect(a).toBe(b)
  })
})
