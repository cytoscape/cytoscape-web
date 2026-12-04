// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { formatGradient, legacyGradientPatch, parseGradient } from './gradient'

describe('gradient fills', () => {
  it('reads Desktop lingrad and radgrad text and writes it back', () => {
    const linear = parseGradient('lingrad(0.0,0.0;1.0,0.0;0.0,-1;1.0,-52429)')
    expect(linear).toEqual({
      kind: 'linear',
      start: [0, 0],
      end: [1, 0],
      stops: [
        { position: 0, color: -1 },
        { position: 1, color: -52429 },
      ],
    })
    expect(formatGradient(linear!)).toBe('lingrad(0,0;1,0;0,-1;1,-52429)')
    const radial = parseGradient('radgrad(0.5,0.5;0.4,0.4;0.5;0,#ff0000;1,-1)')
    expect(formatGradient(radial!)).toBe(
      'radgrad(0.5,0.5;0.4,0.4;0.5;0,-65536;1,-1)',
    )
  })

  it.each([
    -65536,
    '#ff0000',
    'lingrad(0,0;1,0)',
    'lingrad(0,0;1,0;x,-1)',
    'radgrad(0,0;1,0;0,-1)',
  ])('%s is not a gradient', (value) => {
    expect(parseGradient(value)).toBeUndefined()
  })

  it('writes stops sorted, clamped and strictly increasing', () => {
    expect(
      formatGradient({
        kind: 'linear',
        start: [0, 0],
        end: [1, 0],
        stops: [
          { position: 2, color: -1 },
          { position: 0.5, color: -2 },
          { position: 0.5, color: -3 },
        ],
      }),
    ).toBe('lingrad(0,0;1,0;0.5,-2;0.501,-3;1,-1)')
  })

  it('rewrites a pre-3.8 fillType gradient and removes its fields', () => {
    expect(
      legacyGradientPatch({
        fillType: 'LinearGradient',
        orientation: 'vertical',
        color1: '-65536',
        position1: '0.0',
        color2: '-1',
        position2: '1.0',
        color: -16777216,
      }),
    ).toEqual({
      fillType: undefined,
      orientation: undefined,
      color1: undefined,
      position1: undefined,
      color2: undefined,
      position2: undefined,
      fillColor: 'lingrad(0,0;0,1;0,-65536;1,-1)',
    })
    expect(legacyGradientPatch({ fillColor: -1 })).toBeUndefined()
  })
})
