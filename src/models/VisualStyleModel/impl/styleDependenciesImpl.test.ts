// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  DEFAULT_STYLE_DEPENDENCIES,
  isSameStyleDependencies,
  isStyleDependencyName,
  readStyleDependencies,
  styleDependenciesKey,
} from './styleDependenciesImpl'

const FLIPPED = {
  nodeSizeLocked: true,
  arrowColorMatchesEdge: true,
  nodeCustomGraphicsSizeSync: false,
}

describe('readStyleDependencies', () => {
  it('reads real booleans', () => {
    expect(readStyleDependencies(FLIPPED)).toEqual(FLIPPED)
  })

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a string', 'nodeSizeLocked'],
    ['an array', [true, true, false]],
    [
      'strings',
      { nodeSizeLocked: 'true', nodeCustomGraphicsSizeSync: 'false' },
    ],
    ['numbers', { nodeSizeLocked: 1, nodeCustomGraphicsSizeSync: 0 }],
    [
      'nulls',
      { arrowColorMatchesEdge: null, nodeCustomGraphicsSizeSync: null },
    ],
  ])('gives the defaults for %s', (_label, value) => {
    expect(readStyleDependencies(value)).toEqual(DEFAULT_STYLE_DEPENDENCIES)
  })

  it('reads own keys only, and returns no other key', () => {
    const inherited = Object.create({ nodeSizeLocked: true })
    expect(readStyleDependencies(inherited).nodeSizeLocked).toBe(false)

    const hostile = JSON.parse(
      '{"__proto__":{"nodeSizeLocked":true},"constructor":{"x":1},"extra":true}',
    )
    const read = readStyleDependencies(hostile)
    expect(read).toEqual(DEFAULT_STYLE_DEPENDENCIES)
    expect(Object.getPrototypeOf(read)).toBe(Object.prototype)
  })

  it('completes a partial value from the given base', () => {
    expect(readStyleDependencies({ nodeSizeLocked: false }, FLIPPED)).toEqual({
      ...FLIPPED,
      nodeSizeLocked: false,
    })
  })

  it('returns a new object the caller may freeze', () => {
    expect(readStyleDependencies(undefined)).not.toBe(
      DEFAULT_STYLE_DEPENDENCIES,
    )
  })
})

describe('comparing', () => {
  it('tells every option apart', () => {
    const keys = new Set([styleDependenciesKey(DEFAULT_STYLE_DEPENDENCIES)])
    for (const name of Object.keys(FLIPPED) as Array<keyof typeof FLIPPED>) {
      const other = { ...DEFAULT_STYLE_DEPENDENCIES, [name]: FLIPPED[name] }
      expect(isSameStyleDependencies(other, DEFAULT_STYLE_DEPENDENCIES)).toBe(
        false,
      )
      keys.add(styleDependenciesKey(other))
    }
    expect(keys.size).toBe(4)
  })

  it('knows the names', () => {
    expect(isStyleDependencyName('nodeSizeLocked')).toBe(true)
    expect(isStyleDependencyName('tableDisplayConfiguration')).toBe(false)
    expect(isStyleDependencyName('__proto__')).toBe(false)
    expect(isStyleDependencyName(undefined)).toBe(false)
  })
})
