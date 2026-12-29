// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { FALLBACK_STYLE_ID, SharedStyle } from '../SharedStyle'
import { VisualPropertyName } from '../VisualPropertyName'
import { VisualStyle } from '../VisualStyle'
import { PRESET_VISUAL_STYLES } from './presetVisualStyles'
import {
  createBuiltinStyles,
  getBuiltinOriginal,
  isBuiltinStyleId,
  isReusableStyleId,
  isSameVisualStyle,
  isStyleSavedWithWorkspace,
  isUsableRecordKey,
  isStyleNameTaken,
  MAX_STYLE_NAME_LENGTH,
  normalizeStyleName,
  pickMergeCandidate,
  projectEffectiveStyle,
  splitBypasses,
  uniqueRegistryStyleName,
} from './sharedStyleImpl'
import { createVisualStyle } from './visualStyleFnImpl'
import * as VisualStyleImpl from './visualStyleImpl'
import { DEFAULT_STYLE_DEPENDENCIES } from '@/models/VisualStyleModel/impl/styleDependenciesImpl'

const style = (
  id: string,
  name: string,
  overrides: Partial<SharedStyle> = {},
): SharedStyle => ({
  id,
  name,
  kind: 'workspace',
  dependencies: DEFAULT_STYLE_DEPENDENCIES,
  visualStyle: createVisualStyle(),
  createdAt: 1,
  ...overrides,
})

// #1072: the star must not decide what a workspace saves
describe('isStyleSavedWithWorkspace', () => {
  const plain = style('a', 'A')
  const own = style('b', 'B', { favorite: true })
  const carried = style('c', 'C', { favorite: true, carriedOver: true })
  const preset = createBuiltinStyles()[0]
  const editedPreset = {
    ...preset,
    visualStyle: VisualStyleImpl.setDefault(
      preset.visualStyle,
      VisualPropertyName.NodeBackgroundColor,
      '#123456',
    ),
  }

  it.each([
    ['a workspace style', plain, true, true],
    ['a favorite of this workspace', own, true, true],
    ['a favorite carried over from another', carried, true, false],
    ['an unchanged preset', preset, true, false],
    // Opening a workspace resets the presets: unsaved, the edits would be lost
    ['an edited preset', editedPreset, true, true],
  ])('%s', (_label, value, whenUsed, whenUnused) => {
    expect(isStyleSavedWithWorkspace(value, true)).toBe(whenUsed)
    expect(isStyleSavedWithWorkspace(value, false)).toBe(whenUnused)
  })
})

describe('built-in styles', () => {
  it('are the presets, with Minimal as the fallback', () => {
    const builtins = createBuiltinStyles()
    expect(builtins.map((s) => s.id)).toEqual(
      PRESET_VISUAL_STYLES.map((p) => p.id),
    )
    expect(builtins.every((s) => s.kind === 'builtin')).toBe(true)
    expect(isBuiltinStyleId(FALLBACK_STYLE_ID)).toBe(true)
    expect(builtins.find((s) => s.id === FALLBACK_STYLE_ID)?.name).toBe(
      'Minimal',
    )
  })

  it('are copies, never the shared preset objects', () => {
    const [first] = createBuiltinStyles()
    expect(first.visualStyle).not.toBe(PRESET_VISUAL_STYLES[0].visualStyle)
    expect(first.visualStyle).toEqual(PRESET_VISUAL_STYLES[0].visualStyle)
    expect(getBuiltinOriginal(FALLBACK_STYLE_ID)).not.toBe(
      PRESET_VISUAL_STYLES[0].visualStyle,
    )
  })

  it('does not treat a workspace id as a built-in', () => {
    expect(isBuiltinStyleId('some-uuid')).toBe(false)
    expect(getBuiltinOriginal('some-uuid')).toBeUndefined()
  })
})

describe('splitBypasses / projectEffectiveStyle', () => {
  const bypassed = VisualStyleImpl.setBypass(
    createVisualStyle(),
    VisualPropertyName.NodeBackgroundColor,
    ['n1'],
    '#FF0000',
  )

  it('moves bypasses out of the style', () => {
    const { visualStyle, bypasses } = splitBypasses(bypassed)
    expect(visualStyle.nodeBackgroundColor.bypassMap.size).toBe(0)
    expect(bypasses.nodeBackgroundColor?.get('n1')).toBe('#FF0000')
    // The input is not mutated.
    expect(bypassed.nodeBackgroundColor.bypassMap.size).toBe(1)
  })

  it('returns a bypass-free style unchanged', () => {
    const plain = createVisualStyle()
    const { visualStyle, bypasses } = splitBypasses(plain)
    expect(visualStyle).toBe(plain)
    expect(bypasses).toEqual({})
  })

  it('gives an empty Map to a bypassMap that is missing or not a Map', () => {
    const plain = JSON.parse(JSON.stringify(createVisualStyle())) as Record<
      string,
      any
    >
    delete plain.nodeShape.bypassMap
    const { visualStyle, bypasses } = splitBypasses(plain as VisualStyle)
    for (const vp of Object.values(visualStyle)) {
      expect(vp.bypassMap).toBeInstanceOf(Map)
      expect(vp.bypassMap.size).toBe(0)
    }
    expect(bypasses).toEqual({})
  })

  it('leaves a top-level value that is not an object alone', () => {
    const withLabel = { ...createVisualStyle(), label: 'v1' } as VisualStyle
    const { visualStyle, bypasses } = splitBypasses(withLabel)
    expect((visualStyle as unknown as Record<string, unknown>).label).toBe('v1')
    expect(bypasses).toEqual({})
  })

  it('round-trips: projecting the split gives the original back', () => {
    const { visualStyle, bypasses } = splitBypasses(bypassed)
    expect(projectEffectiveStyle(visualStyle, bypasses)).toEqual(bypassed)
  })

  it('shares every property without a bypass with the shared style', () => {
    const { visualStyle, bypasses } = splitBypasses(bypassed)
    const effective = projectEffectiveStyle(visualStyle, bypasses)
    expect(effective.nodeShape).toBe(visualStyle.nodeShape)
    expect(effective.nodeBackgroundColor).not.toBe(
      visualStyle.nodeBackgroundColor,
    )
  })

  it('returns the shared style itself when a network has no bypasses', () => {
    const shared = createVisualStyle()
    expect(projectEffectiveStyle(shared, {})).toBe(shared)
    expect(
      projectEffectiveStyle(shared, { nodeBackgroundColor: new Map() }),
    ).toBe(shared)
  })
})

describe('style names', () => {
  it('normalizes untrusted names', () => {
    expect(normalizeStyleName('  a\u0000b\n  c  ')).toBe('a b c')
    expect(normalizeStyleName('x'.repeat(500))).toHaveLength(
      MAX_STYLE_NAME_LENGTH,
    )
  })

  it('compares names case-insensitively', () => {
    const styles = [style('a', 'Minimal')]
    expect(isStyleNameTaken('minimal', styles)).toBe(true)
    expect(isStyleNameTaken('minimal', styles, 'a')).toBe(false)
    expect(isStyleNameTaken('Other', styles)).toBe(false)
  })

  it('never repeats a name', () => {
    const styles = [style('a', 'Default'), style('b', 'default 2')]
    expect(uniqueRegistryStyleName('Default', styles, 'New Style')).toBe(
      'Default 3',
    )
    expect(uniqueRegistryStyleName('Fresh', styles, 'New Style')).toBe('Fresh')
    expect(uniqueRegistryStyleName('  ', styles, 'New Style')).toBe('New Style')
    // Renaming a style to its own name keeps it.
    expect(uniqueRegistryStyleName('Default', styles, 'X', 'a')).toBe('Default')
  })

  it('keeps a numbered name within the length limit', () => {
    const long = 'y'.repeat(MAX_STYLE_NAME_LENGTH)
    const name = uniqueRegistryStyleName(long, [style('a', long)], 'X')
    expect(name.length).toBeLessThanOrEqual(MAX_STYLE_NAME_LENGTH)
    expect(name.endsWith(' 2')).toBe(true)
  })

  it('never leaves a double blank before the number', () => {
    // A blank exactly where the stem is cut.
    const base = 'a'.repeat(MAX_STYLE_NAME_LENGTH - 9) + ' ' + 'b'.repeat(8)
    const name = uniqueRegistryStyleName(base, [style('a', base)], 'X')
    expect(name).toBe('a'.repeat(MAX_STYLE_NAME_LENGTH - 9) + ' 2')
    expect(normalizeStyleName(name)).toBe(name)
  })

  it('accepts names that are object keys without special meaning', () => {
    const styles = [style('a', '__proto__')]
    expect(isStyleNameTaken('__proto__', styles)).toBe(true)
    expect(uniqueRegistryStyleName('__proto__', styles, 'X')).toBe(
      '__proto__ 2',
    )
  })
})

describe('id checks', () => {
  it.each(['__proto__', 'constructor', 'prototype', '', 7, undefined])(
    'refuse %s as a record key',
    (id) => {
      expect(isUsableRecordKey(id)).toBe(false)
    },
  )

  it('accept ordinary network ids as record keys', () => {
    expect(isUsableRecordKey('a7f3-net')).toBe(true)
    expect(isUsableRecordKey('net_12 with spaces')).toBe(true)
  })

  it.each([
    '__proto__',
    'constructor',
    '',
    '-leading-dash',
    'has space',
    'x'.repeat(129),
    42,
  ])('do not reuse %s as a style id', (id) => {
    expect(isReusableStyleId(id)).toBe(false)
  })

  it('reuse uuids and preset ids', () => {
    expect(isReusableStyleId('3f2b9c1e-7d4a-4b8e-9a1f-0c2d3e4f5a6b')).toBe(true)
    expect(isReusableStyleId(FALLBACK_STYLE_ID)).toBe(true)
  })
})

describe('pickMergeCandidate', () => {
  it('prefers the id the CX2 names, then a built-in, then the oldest', () => {
    const old = style('old', 'Old', { createdAt: 1 })
    const young = style('young', 'Young', { createdAt: 5 })
    const builtin = style('preset-minimal', 'Minimal', {
      kind: 'builtin',
      createdAt: 0,
    })
    expect(pickMergeCandidate([young, old], 'young')?.id).toBe('young')
    expect(pickMergeCandidate([young, old, builtin])?.id).toBe('preset-minimal')
    expect(pickMergeCandidate([young, old])?.id).toBe('old')
    expect(pickMergeCandidate([young, old], 'missing')?.id).toBe('old')
    expect(pickMergeCandidate([])).toBeUndefined()
  })
})

// Review on #1064: lodash's isEqual finds Map { A => B } equal to
// Map { B => A }, which made a real edit look like a no-op
describe('isSameVisualStyle', () => {
  const withValueMap = (entries: Array<[string, string]>): VisualStyle => {
    const style = createVisualStyle()
    return {
      ...style,
      nodeLabel: {
        ...style.nodeLabel,
        mapping: {
          type: 'discrete',
          attribute: 'name',
          visualPropertyType: 'string',
          defaultValue: '',
          vpValueMap: new Map(entries),
        },
      },
    } as unknown as VisualStyle
  }

  it('tells a swapped key and value apart', () => {
    expect(
      isSameVisualStyle(withValueMap([['A', 'B']]), withValueMap([['B', 'A']])),
    ).toBe(false)
  })

  it('finds equal styles equal, whatever the Map insertion order', () => {
    expect(
      isSameVisualStyle(
        withValueMap([
          ['a', 'x'],
          ['b', 'y'],
        ]),
        withValueMap([
          ['b', 'y'],
          ['a', 'x'],
        ]),
      ),
    ).toBe(true)
  })

  it('tells a changed value or a different size apart', () => {
    expect(
      isSameVisualStyle(withValueMap([['A', 'B']]), withValueMap([['A', 'X']])),
    ).toBe(false)
    expect(
      isSameVisualStyle(
        withValueMap([['A', 'B']]),
        withValueMap([
          ['A', 'B'],
          ['C', 'D'],
        ]),
      ),
    ).toBe(false)
  })
})
