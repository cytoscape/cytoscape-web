// @vitest-environment node
import { readdirSync, readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

import { createCyNetworkFromCx2 } from '@/models/CxModel/impl/converter'
import { styleFingerprint } from '@/models/CxModel/impl/styleFingerprint'
import {
  FALLBACK_STYLE_ID,
  NetworkStyleBinding,
  SharedStyle,
  VisualPropertyName,
} from '@/models/VisualStyleModel'
import {
  createBuiltinStyles,
  getBuiltinStyle,
  splitBypasses,
} from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import * as VisualStyleImpl from '@/models/VisualStyleModel/impl/visualStyleImpl'
import {
  buildWorkspaceStyles,
  parseWorkspaceStyles,
  planWorkspaceStyles,
  toTime,
} from './workspaceStylesDocument'
import { DEFAULT_STYLE_DEPENDENCIES } from '@/models/VisualStyleModel/impl/styleDependenciesImpl'

const BG = VisualPropertyName.NodeBackgroundColor
const minimal = getBuiltinStyle(FALLBACK_STYLE_ID)!
const colored = (color: string) =>
  VisualStyleImpl.setDefault(minimal.visualStyle, BG, color)

const style = (id: string, extra: Partial<SharedStyle> = {}): SharedStyle => ({
  id,
  name: id,
  kind: 'workspace',
  dependencies: DEFAULT_STYLE_DEPENDENCIES,
  visualStyle: colored('#111111'),
  createdAt: 1,
  ...extra,
})
const editedMinimal = (color: string): SharedStyle => ({
  ...minimal,
  visualStyle: colored(color),
})
const bind = (networkId: string, styleId: string): NetworkStyleBinding => ({
  networkId,
  styleId,
  bypasses: {},
})

const registry = (...styles: SharedStyle[]): Record<string, SharedStyle> =>
  Object.fromEntries(
    [...createBuiltinStyles(), ...styles].map((s) => [s.id, s]),
  )
const byNetwork = (...bindings: NetworkStyleBinding[]) =>
  Object.fromEntries(bindings.map((b) => [b.networkId, b]))

const build = (styles: SharedStyle[], ...bindings: NetworkStyleBinding[]) =>
  buildWorkspaceStyles(
    { styles: registry(...styles), bindings: byNetwork(...bindings) },
    bindings.map((b) => b.networkId),
  )

/** The document as read for a workspace with these networks. */
const parse = (value: unknown) =>
  parseWorkspaceStyles(value, ['a', 'b', 'c', 'd'])

/** What NDEx gives back: the document as JSON. */
const viaNdex = (document: unknown) =>
  parse(JSON.parse(JSON.stringify(document)))!

const none = () => false
const ids = (styles: readonly { id: string }[]) => styles.map((s) => s.id)

describe('toTime', () => {
  it.each([
    [new Date(1234), 1234],
    [1234, 1234],
    ['1970-01-01T00:00:01.234Z', 1234],
    ['soon', undefined],
    [new Date('soon'), undefined],
    [undefined, undefined],
    [null, undefined],
    [{}, undefined],
  ])('reads %j', (value, time) => {
    expect(toTime(value)).toBe(time)
  })
})

describe('buildWorkspaceStyles', () => {
  it('saves the styles of the workspace, used or not, favorite or not', () => {
    const document = build([style('used'), style('unused')], bind('a', 'used'))
    expect(document.version).toBe(1)
    expect(ids(document.styles)).toEqual(['used', 'unused'])
    expect(document.bindings).toEqual([{ networkId: 'a', styleId: 'used' }])
  })

  // The star must not change what a workspace saves
  it('saves the same document whether or not a style is a favorite', () => {
    const plain = build([style('mine')])
    expect(build([style('mine', { favorite: true })])).toEqual(plain)
  })

  it('saves a carried-over favorite and a preset only while used', () => {
    const carried = style('fav', { favorite: true, carriedOver: true })
    expect(build([carried]).styles).toEqual([])
    const used = build([carried], bind('a', 'fav'), bind('b', minimal.id))
    expect(ids(used.styles).sort()).toEqual(['fav', minimal.id].sort())
  })

  it('saves an edited preset, used or not, and an unchanged one only while used', () => {
    expect(build([]).styles).toEqual([])
    const [entry, ...others] = viaNdex(build([editedMinimal('#AAAAAA')])).styles
    expect(others).toEqual([])
    expect(entry.id).toBe(minimal.id)
    expect(entry.visualStyle[BG].defaultValue).toBe('#AAAAAA')
  })

  it('writes no local flag and no bypass', () => {
    const [entry] = build(
      [style('fav', { favorite: true, carriedOver: true })],
      {
        ...bind('a', 'fav'),
        bypasses: { [BG]: new Map([['n1', '#00FF00']]) },
        pending: true,
      },
    ).styles
    expect(Object.keys(entry).sort()).toEqual(
      ['createdAt', 'dependencies', 'id', 'kind', 'name', 'visualStyle'].sort(),
    )
    expect(JSON.stringify(entry)).not.toContain('#00FF00')
  })

  it('records which version of a network the style goes with', () => {
    const document = buildWorkspaceStyles(
      {
        styles: registry(),
        bindings: byNetwork(bind('a', minimal.id), bind('b', minimal.id)),
      },
      ['a', 'b'],
      (id) => (id === 'a' ? 1234 : undefined),
    )
    expect(viaNdex(document).bindings).toEqual([
      { networkId: 'a', styleId: minimal.id, networkModified: 1234 },
      { networkId: 'b', styleId: minimal.id },
    ])
  })

  it('prefers the version a style was opened with', () => {
    const document = buildWorkspaceStyles(
      {
        styles: registry(),
        bindings: byNetwork({
          ...bind('a', minimal.id),
          networkModified: 1000,
        }),
      },
      ['a'],
      () => 2000,
    )
    expect(document.bindings[0].networkModified).toBe(1000)
  })

  it('leaves out networks that are not in the workspace', () => {
    const document = buildWorkspaceStyles(
      {
        styles: registry(),
        bindings: byNetwork(bind('a_sub', minimal.id)),
      },
      ['a'],
    )
    expect(document.bindings).toEqual([])
    expect(document.styles).toEqual([])
  })
})

describe('a document saved to NDEx and read back', () => {
  const dir = path.resolve(__dirname, '../../../test/fixtures/cx2/valid')
  const files = readdirSync(dir).filter((f) => f.endsWith('.cx2'))

  it.each(files)('keeps the style of %s', (file) => {
    const cx = JSON.parse(readFileSync(path.join(dir, file), 'utf8'))
    const { visualStyle } = splitBypasses(
      createCyNetworkFromCx2('fixture', cx).visualStyle,
    )
    const { styles } = viaNdex(build([style('mine', { visualStyle })]))
    expect(styles).toHaveLength(1)
    expect(styleFingerprint(styles[0].visualStyle)).toBe(
      styleFingerprint(visualStyle),
    )
  })

  it('keeps the values of a discrete mapping', () => {
    const visualStyle = VisualStyleImpl.setDiscreteMappingValue(
      VisualStyleImpl.createDiscreteMapping(
        minimal.visualStyle,
        BG,
        'type',
        'string',
      ),
      BG,
      ['gene'],
      '#ABCDEF',
    )
    const { styles } = viaNdex(build([style('mine', { visualStyle })]))
    const mapping = styles[0].visualStyle[BG].mapping as unknown as {
      vpValueMap: Map<string, string>
    }
    expect(mapping.vpValueMap.get('gene')).toBe('#ABCDEF')
  })
})

describe('parseWorkspaceStyles', () => {
  const valid = () =>
    JSON.parse(
      JSON.stringify(
        build([style('one'), style('two')], bind('a', 'one'), bind('b', 'two')),
      ),
    )

  it('reads nothing from a workspace saved without styles', () => {
    expect(parse(undefined)).toBeUndefined()
  })

  it.each([
    ['a string', 'styles'],
    ['null', null],
    ['a list', []],
    ['an unknown version', { ...valid(), version: 2 }],
    ['no list of styles', { ...valid(), styles: {} }],
    ['no list of bindings', { ...valid(), bindings: null }],
  ])('reads nothing from %s', (_label, value) => {
    expect(parse(value)).toBeUndefined()
  })

  it.each(['elsewhere', 'toString'])(
    'skips a binding to %s, not a network of the workspace',
    (networkId) => {
      const document = valid()
      document.bindings.push({ networkId, styleId: 'one' })
      const { bindings } = parse(document)!
      expect(bindings.map((b) => b.networkId)).toEqual(['a', 'b'])
    },
  )

  // Review on #1144: the lists of properties are sorted by their display name
  it('skips a style with a property that has no display name, and its bindings', () => {
    const document = valid()
    delete document.styles[0].visualStyle.nodeShape.displayName
    const id = document.styles[0].id
    const parsed = parse(document)!
    expect(parsed.styles.map((s) => s.id)).not.toContain(id)
    expect(parsed.bindings.map((b) => b.styleId)).not.toContain(id)
  })

  it('ignores local flags in the document', () => {
    const document = valid()
    Object.assign(document.styles[0], { favorite: true, carriedOver: true })
    const [first] = parse(document)!.styles
    expect('favorite' in first).toBe(false)
    expect('carriedOver' in first).toBe(false)
  })

  // Attacker-controlled ids would otherwise reach plain-object records
  it.each(['__proto__', 'constructor', 'prototype', '', 'a b', 7, null, {}])(
    'skips a style with the id %j, and the bindings to it',
    (id) => {
      const document = valid()
      document.styles[0].id = id
      document.bindings[0].styleId = id
      const parsed = parse(document)!
      expect(ids(parsed.styles)).toEqual(['two'])
      expect(parsed.bindings).toEqual([{ networkId: 'b', styleId: 'two' }])
      expect(({} as Record<string, unknown>).visualStyle).toBeUndefined()
    },
  )

  it('skips malformed entries and keeps the others', () => {
    const document = valid()
    document.styles[0].visualStyle[BG].mapping = { type: 'discrete' }
    document.styles.unshift(null, 'x', { id: 'half' })
    document.bindings.unshift(
      null,
      { networkId: '__proto__', styleId: 'two' },
      { networkId: 'c', styleId: 'missing' },
      { networkId: 3, styleId: 'two' },
      { networkId: 'd', styleId: 'two', networkModified: 'soon' },
    )
    const parsed = parse(document)!
    expect(ids(parsed.styles)).toEqual(['two'])
    expect(parsed.bindings).toEqual([{ networkId: 'b', styleId: 'two' }])
  })

  it('keeps the first of two styles, or bindings, with one id', () => {
    const document = valid()
    document.styles.push({ ...document.styles[0], name: 'Second' })
    document.bindings.push({ networkId: 'a', styleId: 'two' })
    const parsed = parse(document)!
    expect(parsed.styles.map((s) => s.name)).toEqual(['one', 'two'])
    expect(parsed.bindings).toHaveLength(2)
    expect(parsed.bindings[0].styleId).toBe('one')
  })

  it('gives a property the document predates its default', () => {
    const document = valid()
    delete document.styles[0].visualStyle[BG]
    const [first] = parse(document)!.styles
    expect(first.visualStyle[BG].defaultValue).toBeDefined()
    expect(first.visualStyle[BG].bypassMap).toBeInstanceOf(Map)
  })

  it('drops keys that are not visual properties', () => {
    const document = JSON.parse(
      JSON.stringify(valid()).replace(
        '"visualStyle":{',
        '"visualStyle":{"__proto__":{"polluted":true},"extra":1,',
      ),
    )
    const [first] = parse(document)!.styles
    expect('polluted' in first.visualStyle).toBe(false)
    expect('extra' in first.visualStyle).toBe(false)
  })

  it('refuses a workspace style with the id of a preset', () => {
    const document = valid()
    document.styles[0].id = minimal.id
    expect(ids(parse(document)!.styles)).toEqual(['two'])
  })

  // One this version no longer ships, or a made-up one
  it('reads a preset it does not know as a workspace style', () => {
    const document = valid()
    document.styles[0].kind = 'builtin'
    const [first] = parse(document)!.styles
    expect(first.kind).toBe('workspace')
    expect(first.id).toBe('one')
  })
})

describe('planWorkspaceStyles', () => {
  it('adds the styles and binds the networks, bypasses to be read later', () => {
    const parsed = viaNdex(
      build([style('s'), style('unused')], bind('a', 's'), bind('b', 's')),
    )
    const plan = planWorkspaceStyles(parsed, [], none)
    expect(ids(plan.styles)).toEqual(['s', 'unused'])
    expect(plan.bindings).toEqual([
      { networkId: 'a', styleId: 's', bypasses: {}, pending: true },
      { networkId: 'b', styleId: 's', bypasses: {}, pending: true },
    ])
  })

  it('leaves a network changed after the workspace to its own CX2', () => {
    const parsed = viaNdex(build([style('s')], bind('a', 's'), bind('b', 's')))
    const plan = planWorkspaceStyles(parsed, [], (id) => id === 'a')
    expect(plan.bindings.map((b) => b.networkId)).toEqual(['b'])
  })

  it('keeps which version of a network the style goes with', () => {
    const document = build([style('s')], bind('a', 's'), bind('b', 's'))
    document.bindings[0].networkModified = 1000
    const versions = (workspaceTime?: number) =>
      planWorkspaceStyles(
        viaNdex(document),
        [],
        none,
        workspaceTime,
      ).bindings.map((b) => b.networkModified)
    expect(versions(2000)).toEqual([1000, 2000])
    expect(versions()).toEqual([1000, undefined])
  })

  describe('presets', () => {
    it.each([
      ['used', [bind('a', minimal.id)]],
      ['unused', []],
    ])('applies the changes saved with one that is %s', (_label, bindings) => {
      const saved = viaNdex(build([editedMinimal('#AAAAAA')], ...bindings))
      const plan = planWorkspaceStyles(saved, [], none)
      expect(plan.styles).toHaveLength(1)
      expect(plan.styles[0]).toMatchObject({
        id: minimal.id,
        name: 'Minimal',
        kind: 'builtin',
        createdAt: 0,
      })
      expect(plan.styles[0].visualStyle[BG].defaultValue).toBe('#AAAAAA')
      expect(plan.bindings.map((b) => b.styleId)).toEqual(
        bindings.map(() => minimal.id),
      )
    })

    // A preset has a row only while it is edited
    it.each(createBuiltinStyles().map((preset) => [preset.name, preset.id]))(
      'writes nothing for %s saved unchanged, and binds its networks',
      (_name, id) => {
        const plan = planWorkspaceStyles(
          viaNdex(build([], bind('a', id))),
          [],
          none,
        )
        expect(plan.styles).toEqual([])
        expect(plan.bindings[0].styleId).toBe(id)
      },
    )

    it('keeps its own name, whatever the document says', () => {
      const document = JSON.parse(
        JSON.stringify(
          build([editedMinimal('#AAAAAA')], bind('a', minimal.id)),
        ),
      )
      document.styles[0].name = 'Renamed'
      const plan = planWorkspaceStyles(parse(document)!, [], none)
      expect(plan.styles[0].name).toBe('Minimal')
    })

    // A later release can ship a preset with the name of a user's style
    it('never takes a style of the user with its name', () => {
      const saved = viaNdex(
        build([style('mine', { name: 'minimal' })], bind('a', 'mine')),
      )
      const plan = planWorkspaceStyles(saved, [], none)
      expect(plan.styles[0]).toMatchObject({
        id: 'mine',
        name: 'minimal 2',
        kind: 'workspace',
      })
    })
  })

  describe('favorites', () => {
    const local = style('fav', {
      name: 'Local name',
      favorite: true,
      carriedOver: true,
    })

    it('binds to an identical one, which then belongs to the workspace', () => {
      const saved = viaNdex(build([style('fav')], bind('a', 'fav')))
      const plan = planWorkspaceStyles(saved, [local], none)
      expect(plan.bindings[0].styleId).toBe('fav')
      expect(plan.styles).toHaveLength(1)
      expect(plan.styles[0]).toMatchObject({
        id: 'fav',
        name: 'Local name',
        favorite: true,
      })
      expect('carriedOver' in plan.styles[0]).toBe(false)
    })

    it('adds a different version next to one, which is not changed', () => {
      const saved = viaNdex(
        build(
          [style('fav', { name: 'Local name', visualStyle: colored('#CC') })],
          bind('a', 'fav'),
        ),
      )
      const plan = planWorkspaceStyles(saved, [local], none)
      expect(plan.styles).toHaveLength(1)
      const [added] = plan.styles
      expect(added.id).not.toBe('fav')
      expect(added.name).toBe('Local name 2')
      expect('favorite' in added).toBe(false)
      expect(plan.bindings[0].styleId).toBe(added.id)
    })

    it('does not merge a style that only looks the same', () => {
      const saved = viaNdex(build([style('other', { name: 'Other' })]))
      const plan = planWorkspaceStyles(saved, [local], none)
      expect(plan.styles).toEqual([
        expect.objectContaining({ id: 'other', name: 'Other' }),
      ])
    })
  })

  it('renames only the style whose name is taken here', () => {
    const local = style('fav', { name: 'Blue', favorite: true })
    const saved = viaNdex(
      build([style('x', { name: 'Blue' }), style('y', { name: 'Blue 2' })]),
    )
    const names = Object.fromEntries(
      planWorkspaceStyles(saved, [local], none).styles.map((s) => [
        s.id,
        s.name,
      ]),
    )
    expect(names).toEqual({ x: 'Blue 3', y: 'Blue 2' })
  })
})

// The local styles a browser has after opening a workspace, without a database
const open = (document: unknown, before: readonly SharedStyle[]) => {
  const kept = before
    .filter((s) => s.favorite === true)
    .map((s) => ({ ...s, carriedOver: true }))
  const plan = planWorkspaceStyles(viaNdex(document), kept, none)
  const after = new Map<string, SharedStyle>(kept.map((s) => [s.id, s]))
  plan.styles.forEach((s) => after.set(s.id, s))
  return { styles: [...after.values()], bindings: plan.bindings }
}

describe('working in more than one browser or workspace', () => {
  it('does not add a favorite of another workspace until it is used', () => {
    const saved = build(
      [style('f1', { favorite: true })],
      bind('a', minimal.id),
    )
    const { styles } = open(saved, [style('f2', { favorite: true })])

    expect(ids(build(styles, bind('a', minimal.id)).styles).sort()).toEqual(
      ['f1', minimal.id].sort(),
    )
    expect(ids(build(styles, bind('a', 'f2')).styles).sort()).toEqual([
      'f1',
      'f2',
    ])
  })

  it('does not pile up versions of a favorite edited between openings', () => {
    let document = build([style('fav', { favorite: true })])
    let fav = style('fav', { favorite: true })
    const counts: number[] = []
    for (const color of ['#000001', '#000002', '#000003', '#000004']) {
      fav = { ...fav, visualStyle: colored(color) }
      const { styles } = open(document, [fav])
      document = build(styles)
      counts.push(document.styles.length)
    }
    expect(counts).toEqual([1, 1, 1, 1])
  })

  it('brings a deleted favorite back only with its own workspace', () => {
    const own = build([style('fav', { favorite: true })])
    const visited = open(build([style('s')]), [
      style('fav', { favorite: true }),
    ])
    const other = build(visited.styles)

    expect(ids(open(other, []).styles)).toEqual(['s'])
    expect(ids(open(own, []).styles)).toEqual(['fav'])
  })

  it('shows each workspace as saved when switching between two', () => {
    const w1 = build([editedMinimal('#000001')], bind('a', minimal.id))
    const w2 = build([editedMinimal('#000002')], bind('b', minimal.id))
    const color = (styles: SharedStyle[]) =>
      styles.map((s) => s.visualStyle[BG].defaultValue)

    const first = open(w1, [])
    const second = open(w2, first.styles)
    expect(color(second.styles)).toEqual(['#000002'])
    expect(color(open(w1, second.styles).styles)).toEqual(['#000001'])
  })

  it('keeps the changes to a preset in the workspace they were made in', () => {
    const changed = build([editedMinimal('#000001')])
    const plain = build([style('s')], bind('a', 's'))

    const other = open(plain, open(changed, []).styles)
    expect(ids(other.styles)).toEqual(['s'])
    expect(ids(build(other.styles).styles)).toEqual(['s'])

    const [back] = open(changed, other.styles).styles
    expect(back.visualStyle[BG].defaultValue).toBe('#000001')
  })
})

describe('style dependencies (#1155)', () => {
  const locked = { ...DEFAULT_STYLE_DEPENDENCIES, nodeSizeLocked: true }

  it('survive save and open', () => {
    const parsed = viaNdex(
      build([style('s', { dependencies: locked })], bind('a', 's')),
    )
    const plan = planWorkspaceStyles(parsed, [], none)
    expect(plan.styles[0].dependencies).toEqual(locked)
  })

  it('count as a change of a preset', () => {
    const saved = viaNdex(
      build([{ ...minimal, dependencies: locked }], bind('a', minimal.id)),
    )
    const plan = planWorkspaceStyles(saved, [], none)
    expect(plan.styles).toHaveLength(1)
    expect(plan.styles[0]).toMatchObject({
      id: minimal.id,
      kind: 'builtin',
      dependencies: locked,
    })
  })

  it('keep a style apart from a local favorite that differs only in them', () => {
    const favorite = style('s', { favorite: true })
    const saved = viaNdex(
      build([style('s', { dependencies: locked })], bind('a', 's')),
    )
    const [added] = planWorkspaceStyles(saved, [favorite], none).styles
    expect(added.id).not.toBe('s')
    expect(added.dependencies).toEqual(locked)
  })

  it.each([
    ['absent', undefined],
    ['not booleans', { nodeSizeLocked: 'true', nodeCustomGraphicsSizeSync: 0 }],
    ['a reserved key', JSON.parse('{"__proto__":{"nodeSizeLocked":true}}')],
  ])('read as the defaults when %s', (_label, dependencies) => {
    const document = build([style('s', { dependencies: locked })])
    const [entry] = JSON.parse(JSON.stringify(document)).styles
    const parsed = parse({ ...document, styles: [{ ...entry, dependencies }] })
    expect(parsed?.styles[0].dependencies).toEqual(DEFAULT_STYLE_DEPENDENCIES)
  })
})
