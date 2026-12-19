// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  resolveLayers,
  resolveNodeGraphics,
  stackNodeGraphics,
} from './nodeGraphicsResolve'

const HOOK_ID = 'hook-1'
const URL = 'https://example.com/a.png'

describe('resolveNodeGraphics', () => {
  describe('declining', () => {
    it.each([
      ['null', null],
      ['undefined', undefined],
      ['an empty string', ''],
    ])('returns null for %s', (_label, value) => {
      expect(resolveNodeGraphics(value as any, HOOK_ID)).toBeNull()
    })

    it.each([
      ['blob:', 'blob:http://localhost/x'],
      ['file:', 'file:///tmp/x.png'],
      ['an unrecognized scheme', 'ftp://example.com/x.png'],
      ['a bare filename', 'x.png'],
    ])('returns null for %s', (_label, value) => {
      expect(resolveNodeGraphics(value, HOOK_ID)).toBeNull()
    })

    it.each([
      ['a number', 42],
      ['a boolean', true],
    ])('returns null for %s rather than throwing', (_label, value) => {
      expect(resolveNodeGraphics(value as any, HOOK_ID)).toBeNull()
    })

    it('returns null for a JSON chart object, which is not an image', () => {
      expect(
        resolveNodeGraphics('{"cy_dataColumns":["a"]}', HOOK_ID),
      ).toBeNull()
    })

    it('returns null when the object carries no usable image', () => {
      expect(resolveNodeGraphics({ image: 'blob:x' }, HOOK_ID)).toBeNull()
    })
  })

  describe('string shorthand', () => {
    it('accepts a bare URL and applies every default', () => {
      expect(resolveNodeGraphics(URL, HOOK_ID)).toEqual({
        image: URL,
        fit: 'contain',
        opacity: 1,
        crossOrigin: 'null',
        containment: 'inside',
        hookId: HOOK_ID,
      })
    })

    it('promotes raw <svg> markup to a data URI', () => {
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>'

      const resolved = resolveNodeGraphics(svg, HOOK_ID)

      expect(resolved?.image).toBe(
        'data:image/svg+xml,' + encodeURIComponent(svg),
      )
    })
  })

  describe('full form', () => {
    it('passes through valid values', () => {
      const resolved = resolveNodeGraphics(
        {
          image: URL,
          fit: 'cover',
          opacity: 0.5,
          crossOrigin: 'anonymous',
          containment: 'over',
        },
        HOOK_ID,
      )

      expect(resolved).toEqual({
        image: URL,
        fit: 'cover',
        opacity: 0.5,
        crossOrigin: 'anonymous',
        containment: 'over',
        hookId: HOOK_ID,
      })
    })

    it('stamps the hookId so removing a hook can drop only its images', () => {
      expect(resolveNodeGraphics(URL, 'other-hook')?.hookId).toBe('other-hook')
    })
  })

  describe('rejecting invalid enum values', () => {
    // Passing these through would make Cytoscape.js warn on every restyle.
    it('falls back to the default fit', () => {
      expect(
        resolveNodeGraphics({ image: URL, fit: 'squish' as any }, HOOK_ID)?.fit,
      ).toBe('contain')
    })

    it('falls back to the default crossOrigin', () => {
      expect(
        resolveNodeGraphics(
          { image: URL, crossOrigin: 'yes-please' as any },
          HOOK_ID,
        )?.crossOrigin,
      ).toBe('null')
    })

    it('falls back to the default containment', () => {
      expect(
        resolveNodeGraphics(
          { image: URL, containment: 'behind' as any },
          HOOK_ID,
        )?.containment,
      ).toBe('inside')
    })
  })

  describe('opacity', () => {
    it.each([
      ['above 1', 5, 1],
      ['below 0', -3, 0],
      ['exactly 0', 0, 0],
      ['exactly 1', 1, 1],
      ['a fraction', 0.25, 0.25],
    ])('clamps %s to %s', (_label, input, expected) => {
      expect(
        resolveNodeGraphics({ image: URL, opacity: input }, HOOK_ID)?.opacity,
      ).toBe(expected)
    })

    it.each([
      ['NaN', NaN],
      ['Infinity', Infinity],
      ['a string', '0.5'],
      ['undefined', undefined],
    ])('defaults to 1 for %s', (_label, input) => {
      expect(
        resolveNodeGraphics({ image: URL, opacity: input as any }, HOOK_ID)
          ?.opacity,
      ).toBe(1)
    })
  })

  describe('clip and overflow', () => {
    it('leaves defaults out, so plain results resolve as before', () => {
      const r = resolveNodeGraphics(
        { image: URL, clip: 'node', overflow: 0 },
        HOOK_ID,
      )
      expect(r).not.toHaveProperty('clip')
      expect(r).not.toHaveProperty('overflow')
    })

    it('expands a single number to every side', () => {
      const r = resolveNodeGraphics(
        { image: URL, clip: 'none', overflow: 12 },
        HOOK_ID,
      )
      expect(r?.clip).toBe('none')
      expect(r?.overflow).toEqual({ top: 12, right: 12, bottom: 12, left: 12 })
    })

    it('fills missing sides with zero and drops bad values', () => {
      const r = resolveNodeGraphics(
        {
          image: URL,
          overflow: { bottom: 20, left: -5, top: Number.NaN } as never,
        },
        HOOK_ID,
      )
      expect(r?.overflow).toEqual({ top: 0, right: 0, bottom: 20, left: 0 })
    })

    it('caps a huge overflow', () => {
      const r = resolveNodeGraphics({ image: URL, overflow: 1e9 }, HOOK_ID)
      expect(r?.overflow?.top).toBe(1000)
    })

    it('ignores an unknown clip', () => {
      expect(
        resolveNodeGraphics({ image: URL, clip: 'bogus' as never }, HOOK_ID),
      ).not.toHaveProperty('clip')
    })
  })

  describe('layers', () => {
    it('puts the first layer at the bottom and the rest above', () => {
      const r = resolveNodeGraphics(
        [
          URL,
          { image: 'https://example.com/b.png', clip: 'none', overflow: 4 },
        ],
        HOOK_ID,
      )
      expect(r?.image).toBe(URL)
      expect(r?.above).toHaveLength(1)
      expect(r?.above?.[0].image).toBe('https://example.com/b.png')
      expect(r?.above?.[0].clip).toBe('none')
      expect(r?.hookId).toBe(HOOK_ID)
    })

    it('drops unusable layers, and declines when none are left', () => {
      expect(resolveNodeGraphics(['', URL], HOOK_ID)).not.toHaveProperty(
        'above',
      )
      expect(resolveNodeGraphics(['', 'blob:x'], HOOK_ID)).toBeNull()
      expect(resolveNodeGraphics([], HOOK_ID)).toBeNull()
    })

    it('draws layers above an over layer over too, keeping bottom-first order', () => {
      const r = resolveNodeGraphics(
        [
          { image: URL },
          { image: URL, containment: 'over' },
          { image: URL },
          { image: URL, containment: 'inside' },
        ],
        HOOK_ID,
      )
      expect([
        r?.containment,
        ...(r?.above ?? []).map((l) => l.containment),
      ]).toEqual(['inside', 'over', 'over', 'over'])
    })

    it('leaves a single over image alone', () => {
      expect(
        resolveNodeGraphics({ image: URL, containment: 'over' }, HOOK_ID)
          ?.containment,
      ).toBe('over')
    })

    it('draws at most eight', () => {
      const r = resolveNodeGraphics(Array(12).fill(URL), HOOK_ID)
      expect(r?.above).toHaveLength(7)
    })
  })
})

describe('stackNodeGraphics', () => {
  const layers = (result: Parameters<typeof resolveLayers>[0]) =>
    resolveLayers(result)

  it('keeps a finite order and drops the default', () => {
    expect(layers({ image: 'https://a/x.png', order: 3 })[0].order).toBe(3)
    expect(
      layers({ image: 'https://a/x.png', order: 0 })[0].order,
    ).toBeUndefined()
    expect(
      layers({ image: 'https://a/x.png', order: Number.NaN })[0].order,
    ).toBeUndefined()
  })

  it('returns null when no hook gave a layer', () => {
    expect(
      stackNodeGraphics([
        { hookId: 'a', layers: [] },
        { hookId: 'b', layers: layers(null) },
      ]),
    ).toBeNull()
  })

  it('credits only the hooks that gave layers', () => {
    const r = stackNodeGraphics([
      { hookId: 'a', layers: [] },
      { hookId: 'b', layers: layers('https://b/x.png') },
    ])
    expect(r?.hookId).toBe('b')
    expect(r?.hookIds).toBeUndefined()
  })

  it('promotes layers stacked above another hook’s over layer', () => {
    const r = stackNodeGraphics([
      {
        hookId: 'a',
        layers: layers({ image: 'https://a/x.png', containment: 'over' }),
      },
      { hookId: 'b', layers: layers({ image: 'https://b/x.png', order: 2 }) },
    ])
    expect(r?.above?.[0].containment).toBe('over')
  })

  it('caps the combined stack, keeping the bottom layers', () => {
    const r = stackNodeGraphics([
      { hookId: 'a', layers: layers(Array(6).fill('https://a/x.png')) },
      {
        hookId: 'b',
        layers: layers(Array(6).fill({ image: 'https://b/x.png', order: -1 })),
      },
    ])
    expect(r?.image).toBe('https://b/x.png')
    expect(r?.above).toHaveLength(7)
    expect(r?.above?.[6].image).toBe('https://a/x.png')
  })
})
