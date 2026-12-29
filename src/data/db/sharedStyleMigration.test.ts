// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  FALLBACK_STYLE_ID,
  NamedVisualStyle,
  VisualPropertyName,
  VisualStyle,
  VisualStyleSet,
} from '@/models/VisualStyleModel'
import { PRESET_VISUAL_STYLES } from '@/models/VisualStyleModel/impl/presetVisualStyles'
import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '@/models/VisualStyleModel/impl/visualStyleImpl'
import {
  LegacyNetworkStyles,
  migrateLegacyStyles,
} from './sharedStyleMigration'
import { DEFAULT_STYLE_DEPENDENCIES } from '@/models/VisualStyleModel/impl/styleDependenciesImpl'

const BG = VisualPropertyName.NodeBackgroundColor

const colored = (color: string): VisualStyle =>
  VisualStyleImpl.setDefault(createVisualStyle(), BG, color)

const withBypass = (vs: VisualStyle, id: string, color: string) =>
  VisualStyleImpl.setBypass(vs, BG, [id], color)

/** A network's style set; the first entry is the active one. */
const network = (
  networkId: string,
  entries: Array<Partial<NamedVisualStyle> & { visualStyle: VisualStyle }>,
): LegacyNetworkStyles => {
  const styles: VisualStyleSet['styles'] = {}
  entries.forEach((entry, i) => {
    const id = entry.id ?? `${networkId}-style-${i}`
    // defineProperty, not assignment: assigning `__proto__` would replace the
    // record's prototype instead of adding an entry (review on #1062).
    Object.defineProperty(styles, id, {
      value: {
        id,
        name: entry.name ?? 'Default',
        visualStyle: entry.visualStyle,
        dependencies: entry.dependencies,
      },
      enumerable: true,
      writable: true,
      configurable: true,
    })
  })
  return {
    networkId,
    styleSet: { activeStyleId: Object.keys(styles)[0], styles },
  }
}

const bindingOf = (
  result: ReturnType<typeof migrateLegacyStyles>,
  networkId: string,
) => result.bindings.find((b) => b.networkId === networkId)

describe('migrateLegacyStyles', () => {
  it('merges into stored styles by content only and keeps stored bindings', () => {
    const stored = (id: string, color: string) => ({
      id,
      name: id,
      kind: 'workspace' as const,
      dependencies: DEFAULT_STYLE_DEPENDENCIES,
      createdAt: 1,
      visualStyle: colored(color),
    })
    const result = migrateLegacyStyles(
      [
        network('a', [
          { id: 's1', visualStyle: colored('#0000FF') },
          { id: 'extra', visualStyle: colored('#333333') },
        ]),
        network('b', [{ id: 's2', visualStyle: colored('#00FF00') }]),
        network('c', [{ id: 's1', visualStyle: colored('#0000FF') }]),
      ],
      [],
      {
        styles: [stored('s1', '#FF0000'), stored('green', '#00FF00')],
        styleIds: new Set(['s1', 'green', 'unreadable']),
        boundNetworkIds: new Set(['a']),
      },
    )
    expect(bindingOf(result, 'a')).toBeUndefined()
    expect(bindingOf(result, 'b')?.styleId).toBe('green')
    const c = bindingOf(result, 'c')!
    expect(c.styleId).not.toBe('s1')
    const ids = result.styles.map((style) => style.id)
    expect(ids).toContain('extra')
    expect(ids).toContain(c.styleId)
    expect(ids).not.toContain('s1')
    expect(ids).not.toContain('green')
    expect(
      result.styles.find((s) => s.id === c.styleId)?.visualStyle[BG]
        .defaultValue,
    ).toBe('#0000FF')
  })

  it('merges identical styles across networks, keeping each network’s bypasses', () => {
    const result = migrateLegacyStyles(
      [
        network('a', [
          { visualStyle: withBypass(colored('#111111'), 'n1', '#FF0000') },
        ]),
        network('b', [
          {
            name: 'Copied',
            visualStyle: withBypass(colored('#111111'), 'n2', '#00FF00'),
          },
        ]),
      ],
      [],
    )
    expect(result.styles).toHaveLength(1)
    const a = bindingOf(result, 'a')!
    const b = bindingOf(result, 'b')!
    expect(a.styleId).toBe(b.styleId)
    expect(a.bypasses[BG]?.get('n1')).toBe('#FF0000')
    expect(b.bypasses[BG]?.get('n2')).toBe('#00FF00')
    expect(a.bypasses[BG]?.has('n2')).toBe(false)
    // The first network's entry came first: its name is kept.
    expect(result.styles[0].name).toBe('Default')
    expect(result.styles[0].visualStyle[BG].bypassMap.size).toBe(0)
  })

  // #1155: the options were the network's, so identical styles could draw
  // differently. Merging them would change how one of the networks looks.
  it('keeps identical styles with different dependencies apart', () => {
    const visualStyle = colored('#111111')
    const locked = { ...DEFAULT_STYLE_DEPENDENCIES, nodeSizeLocked: true }
    const minimal = PRESET_VISUAL_STYLES.find(
      (p) => p.id === FALLBACK_STYLE_ID,
    )!
    const result = migrateLegacyStyles(
      [
        network('a', [{ visualStyle }]),
        network('b', [{ visualStyle, dependencies: locked }]),
        network('c', [{ visualStyle, dependencies: locked }]),
        network('d', [
          { visualStyle: minimal.visualStyle, dependencies: locked },
        ]),
      ],
      [{ id: 't', name: 'Template', visualStyle }],
    )
    const styleOf = (networkId: string) =>
      result.styles.find((s) => s.id === bindingOf(result, networkId)!.styleId)
    expect(styleOf('a')?.dependencies).toEqual(DEFAULT_STYLE_DEPENDENCIES)
    expect(styleOf('b')?.dependencies).toEqual(locked)
    expect(styleOf('c')).toBe(styleOf('b'))
    // Not the preset, which is not locked
    expect(styleOf('d')?.dependencies).toEqual(locked)
    expect(result.styles.find((s) => s.id === 't')?.dependencies).toEqual(
      DEFAULT_STYLE_DEPENDENCIES,
    )
  })

  it('migrates a chart mapping without a fallback', () => {
    const chart = VisualPropertyName.NodeImageChart1
    const mapped = VisualStyleImpl.createDiscreteMapping(
      createVisualStyle(),
      chart,
      'type',
      'string',
    )
    const noFallback: VisualStyle = {
      ...mapped,
      [chart]: {
        ...mapped[chart],
        mapping: { ...mapped[chart].mapping!, defaultValue: undefined as any },
      },
    }
    const result = migrateLegacyStyles(
      [
        network('a', [{ visualStyle: noFallback }]),
        network('b', [{ visualStyle: noFallback }]),
      ],
      [],
    )
    expect(result.styles).toHaveLength(1)
    expect(bindingOf(result, 'b')?.styleId).toBe(result.styles[0].id)
  })

  it('keeps identical entries of one network apart', () => {
    const result = migrateLegacyStyles(
      [
        network('a', [
          { name: 'Original', visualStyle: colored('#111111') },
          { name: 'Duplicate', visualStyle: colored('#111111') },
        ]),
      ],
      [],
    )
    expect(result.styles.map((s) => s.name)).toEqual(['Original', 'Duplicate'])
    expect(bindingOf(result, 'a')?.styleId).toBe(result.styles[0].id)
  })

  it('does not fold two entries of one set into one existing style', () => {
    const result = migrateLegacyStyles(
      [
        network('a', [{ name: 'Shared', visualStyle: colored('#111111') }]),
        network('b', [
          { name: 'Copy 1', visualStyle: colored('#111111') },
          { name: 'Copy 2', visualStyle: colored('#111111') },
        ]),
      ],
      [],
    )
    // b's first entry merges with a's style; its second stays its own.
    expect(result.styles.map((s) => s.name)).toEqual(['Shared', 'Copy 2'])
    expect(bindingOf(result, 'b')?.styleId).toBe(
      bindingOf(result, 'a')?.styleId,
    )
  })

  it('binds a copy of a preset to the built-in', () => {
    const minimal = PRESET_VISUAL_STYLES.find(
      (p) => p.id === FALLBACK_STYLE_ID,
    )!
    const result = migrateLegacyStyles(
      [network('a', [{ name: 'Minimal', visualStyle: minimal.visualStyle }])],
      [],
    )
    expect(result.styles).toEqual([])
    expect(bindingOf(result, 'a')?.styleId).toBe(FALLBACK_STYLE_ID)
  })

  it('registers inactive entries and drops their bypasses', () => {
    const result = migrateLegacyStyles(
      [
        network('a', [
          { name: 'Active', visualStyle: colored('#111111') },
          {
            name: 'Inactive',
            visualStyle: withBypass(colored('#222222'), 'n1', '#FF0000'),
          },
        ]),
      ],
      [],
    )
    const inactive = result.styles.find((s) => s.name === 'Inactive')!
    expect(inactive.visualStyle[BG].bypassMap.size).toBe(0)
    expect(bindingOf(result, 'a')?.bypasses).toEqual({})
  })

  it('adds library templates as they are, never merged', () => {
    const result = migrateLegacyStyles(
      [network('a', [{ name: 'Mine', visualStyle: colored('#111111') }])],
      [{ id: 'template-1', name: 'Mine', visualStyle: colored('#111111') }],
    )
    expect(result.styles.map((s) => s.name)).toEqual(['Mine', 'Mine 2'])
    expect(result.styles[1].id).toBe('template-1')
  })

  it('makes names unique across networks, ignoring case', () => {
    const result = migrateLegacyStyles(
      [
        network('a', [{ name: 'Default', visualStyle: colored('#111111') }]),
        network('b', [{ name: 'default', visualStyle: colored('#222222') }]),
        network('c', [{ name: 'Minimal', visualStyle: colored('#333333') }]),
      ],
      [],
    )
    expect(result.styles.map((s) => s.name)).toEqual([
      'Default',
      'default 2',
      'Minimal 2',
    ])
  })

  it('keeps safe free ids and replaces unsafe or taken ones', () => {
    const result = migrateLegacyStyles(
      [
        network('a', [{ id: 'keep-me', visualStyle: colored('#111111') }]),
        network('b', [{ id: '__proto__', visualStyle: colored('#222222') }]),
        network('c', [
          { id: FALLBACK_STYLE_ID, visualStyle: colored('#333333') },
        ]),
      ],
      [{ id: 'keep-me', name: 'T', visualStyle: colored('#444444') }],
    )
    const ids = result.styles.map((s) => s.id)
    expect(ids[0]).toBe('keep-me')
    expect(ids).not.toContain('__proto__')
    expect(ids).not.toContain(FALLBACK_STYLE_ID)
    expect(new Set(ids).size).toBe(ids.length)
    // Every network was migrated, each to a style with a safe id.
    expect(result.bindings.map((b) => b.networkId)).toEqual(['a', 'b', 'c'])
    const b = result.bindings.find((x) => x.networkId === 'b')!
    expect(b.styleId).not.toBe('__proto__')
    expect(ids).toContain(b.styleId)
  })

  it('skips rows with an unusable network id or an invalid set', () => {
    const broken: LegacyNetworkStyles = {
      networkId: 'broken',
      styleSet: { activeStyleId: 'missing', styles: {} },
    }
    const result = migrateLegacyStyles(
      [
        network('__proto__', [{ visualStyle: colored('#111111') }]),
        broken,
        network('ok', [{ visualStyle: colored('#222222') }]),
      ],
      [],
    )
    expect(result.bindings.map((b) => b.networkId)).toEqual(['ok'])
  })

  it('dates styles in row order', () => {
    const result = migrateLegacyStyles(
      [
        network('a', [{ visualStyle: colored('#111111') }]),
        network('b', [{ visualStyle: colored('#222222') }]),
      ],
      [{ id: 't', name: 'T', visualStyle: colored('#333333') }],
    )
    const dates = result.styles.map((s) => s.createdAt)
    expect(dates).toEqual([...dates].sort((x, y) => x - y))
    expect(new Set(dates).size).toBe(dates.length)
    expect(Math.max(...dates)).toBeLessThan(Date.now())
  })
})
