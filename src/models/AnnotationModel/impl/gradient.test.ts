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

  const writtenPositions = (positions: number[]): number[] => {
    const text = formatGradient({
      kind: 'linear',
      start: [0, 0],
      end: [1, 0],
      stops: positions.map((position, i) => ({ position, color: -i - 1 })),
    })
    return text
      .slice('lingrad('.length, -1)
      .split(';')
      .slice(2)
      .map((stop) => Number(stop.split(',')[0]))
  }

  const expectDesktopStops = (written: number[]): void => {
    for (const p of written) {
      expect(p).toBeGreaterThanOrEqual(0)
      expect(p).toBeLessThanOrEqual(1)
    }
    for (let i = 1; i < written.length; i++) {
      expect(written[i]).toBeGreaterThan(written[i - 1])
    }
  }

  it('spreads stops tied at 1 downward so none exceeds 1', () => {
    const written = writtenPositions([1, 1])
    expect(written).toEqual([0.999, 1])
    expectDesktopStops(written)
    expectDesktopStops(writtenPositions([0.2, 1, 1, 1.5]))
  })

  it('keeps stops strictly increasing after 4-decimal rounding', () => {
    expectDesktopStops(writtenPositions([0, 0.00001]))
    expectDesktopStops(writtenPositions([0.99999, 1]))
    expectDesktopStops(writtenPositions([0.5, 0.50004, 0.50006]))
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
