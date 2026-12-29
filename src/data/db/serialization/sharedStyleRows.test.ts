// @vitest-environment node
import { readdirSync, readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

import { createCyNetworkFromCx2 } from '@/models/CxModel/impl/converter'
import { styleFingerprint } from '@/models/CxModel/impl/styleFingerprint'
import { splitBypasses } from '@/models/VisualStyleModel/impl/sharedStyleImpl'

import {
  FALLBACK_STYLE_ID,
  NetworkStyleBinding,
  SharedStyle,
  VisualPropertyName,
} from '@/models/VisualStyleModel'
import { createVisualStyle } from '@/models/VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '@/models/VisualStyleModel/impl/visualStyleImpl'
import {
  bindingToRow,
  rowToBinding,
  rowToSharedStyle,
  sharedStyleToRow,
  withMissingPropertiesFilled,
} from './sharedStyleRows'
import { DEFAULT_STYLE_DEPENDENCIES } from '@/models/VisualStyleModel/impl/styleDependenciesImpl'

const BG = VisualPropertyName.NodeBackgroundColor

const workspaceStyle = (overrides: Partial<SharedStyle> = {}): SharedStyle => ({
  id: 'style-1',
  name: 'Mine',
  kind: 'workspace',
  dependencies: DEFAULT_STYLE_DEPENDENCIES,
  visualStyle: VisualStyleImpl.setDefault(createVisualStyle(), BG, '#123456'),
  createdAt: 42,
  ...overrides,
})

const row = (overrides: Record<string, unknown> = {}) => ({
  ...sharedStyleToRow(workspaceStyle()),
  ...overrides,
})

describe('shared style rows', () => {
  it('round-trip a style', () => {
    const style = workspaceStyle()
    const result = rowToSharedStyle(sharedStyleToRow(style))
    expect(result).toEqual({ ok: true, value: style })
  })

  it('round-trip the dependencies, and read a bad one as its default', () => {
    const dependencies = {
      nodeSizeLocked: true,
      arrowColorMatchesEdge: true,
      nodeCustomGraphicsSizeSync: false,
    }
    const read = (stored: unknown) => {
      const result = rowToSharedStyle(row({ dependencies: stored }))
      return result.ok ? result.value.dependencies : result.reason
    }
    expect(read(dependencies)).toEqual(dependencies)
    expect(read({ ...dependencies, nodeSizeLocked: 'true' })).toEqual({
      ...dependencies,
      nodeSizeLocked: false,
    })
    for (const bad of [undefined, null, 1, 'x', [true]]) {
      expect(read(bad)).toEqual(DEFAULT_STYLE_DEPENDENCIES)
    }
  })

  it('store Maps as entry lists', () => {
    const stored = sharedStyleToRow(workspaceStyle())
    expect(Array.isArray(stored.visualStyle[BG].bypassMap)).toBe(true)
  })

  it('round-trip an edited built-in', () => {
    const style = workspaceStyle({
      id: FALLBACK_STYLE_ID,
      name: 'Minimal',
      kind: 'builtin',
      createdAt: 0,
    })
    expect(rowToSharedStyle(sharedStyleToRow(style))).toEqual({
      ok: true,
      value: style,
    })
  })

  // #1070: a favorite is a workspace style with a flag
  it('round-trip a favorite', () => {
    const style = workspaceStyle({ favorite: true })
    const stored = sharedStyleToRow(style)
    expect(stored.favorite).toBe(true)
    expect(rowToSharedStyle(stored)).toEqual({ ok: true, value: style })
  })

  it('write no flag for a style that is not a favorite', () => {
    expect('favorite' in sharedStyleToRow(workspaceStyle())).toBe(false)
    const read = rowToSharedStyle(row({ favorite: false }))
    expect(read.ok).toBe(true)
    expect(read.ok && read.value.favorite).toBeFalsy()
  })

  it('read only a true boolean as a favorite', () => {
    for (const value of ['true', 1, {}, null]) {
      const read = rowToSharedStyle(row({ favorite: value }))
      expect(read.ok).toBe(true)
      expect(read.ok && read.value.favorite).toBeFalsy()
    }
  })

  // #1072: brought by Open Workspace from another workspace
  it('round-trip a carried-over favorite', () => {
    const style = workspaceStyle({ favorite: true, carriedOver: true })
    expect(rowToSharedStyle(sharedStyleToRow(style))).toEqual({
      ok: true,
      value: style,
    })
  })

  it('read the carried-over marker only as true, and only on a favorite', () => {
    for (const fields of [
      { carriedOver: true },
      { favorite: true, carriedOver: 'true' },
      { favorite: true, carriedOver: 1 },
    ]) {
      const read = rowToSharedStyle(row(fields))
      expect(read.ok && 'carriedOver' in read.value).toBe(false)
    }
    expect(
      'carriedOver' in sharedStyleToRow(workspaceStyle({ carriedOver: true })),
    ).toBe(false)
  })

  it('round-trip a binding whose network was saved at an unknown time', () => {
    const binding = {
      networkId: 'net-1',
      styleId: 'style-1',
      bypasses: {},
      networkModified: null,
    }
    expect(rowToBinding(bindingToRow(binding))).toEqual({
      ok: true,
      value: binding,
    })
  })

  it('round-trip a binding whose bypasses were not read yet', () => {
    const binding: NetworkStyleBinding = {
      networkId: 'net-1',
      styleId: 'style-1',
      bypasses: {},
      pending: true,
      networkModified: 1000,
    }
    expect(rowToBinding(bindingToRow(binding))).toEqual({
      ok: true,
      value: binding,
    })
    const read = rowToBinding({ ...bindingToRow(binding), pending: 'yes' })
    expect(read.ok && 'pending' in read.value).toBe(false)
    for (const networkModified of ['1000', NaN, Infinity, undefined]) {
      const row = { ...bindingToRow(binding), networkModified }
      const other = rowToBinding(row)
      expect(other.ok && 'networkModified' in other.value).toBe(false)
    }
  })

  it('never make a built-in a favorite', () => {
    const read = rowToSharedStyle(
      row({
        id: FALLBACK_STYLE_ID,
        name: 'Minimal',
        kind: 'builtin',
        favorite: true,
      }),
    )
    expect(read.ok).toBe(true)
    expect(read.ok && read.value.favorite).toBeFalsy()
  })

  it('drop bypasses a row carries', () => {
    const smuggled = sharedStyleToRow(
      workspaceStyle({
        visualStyle: VisualStyleImpl.setBypass(
          createVisualStyle(),
          BG,
          ['n1'],
          '#FF0000',
        ),
      }),
    )
    const result = rowToSharedStyle(smuggled)
    expect(result.ok && result.value.visualStyle[BG].bypassMap.size).toBe(0)
  })

  it('normalize the stored name', () => {
    const result = rowToSharedStyle(row({ name: '  a\u0000b  ' }))
    expect(result.ok && result.value.name).toBe('a b')
  })

  it.each([
    ['not an object', 'nope'],
    ['a reserved id', row({ id: '__proto__' })],
    ['an empty id', row({ id: '' })],
    ['an unknown kind', row({ kind: 'preset' })],
    ['a built-in kind on a workspace id', row({ kind: 'builtin' })],
    ['a workspace kind on a built-in id', row({ id: FALLBACK_STYLE_ID })],
    ['no name', row({ name: '   ' })],
    ['a name that is not text', row({ name: 7 })],
    ['a createdAt that is not a number', row({ createdAt: 'yesterday' })],
    ['a createdAt that is not finite', row({ createdAt: Infinity })],
    ['no visual style', row({ visualStyle: undefined })],
    ['a partial visual style', row({ visualStyle: { nodeShape: {} } })],
  ])('reject %s', (_label, input) => {
    expect(rowToSharedStyle(input).ok).toBe(false)
  })
})

// Review on #1062: these made `String(value)` throw while building the
// rejection message, which aborted reading every other row.
describe('rows with hostile values', () => {
  const hostile = { toString: null, valueOf: null }

  it('reject a kind whose toString is not a function', () => {
    const result = rowToSharedStyle(row({ kind: hostile }))
    expect(result).toEqual({ ok: false, reason: 'invalid kind object' })
  })

  it('reject a bypass property name whose toString is not a function', () => {
    const result = rowToBinding({
      id: 'net-1',
      styleId: 'style-1',
      bypasses: [[hostile, []]],
    })
    expect(result).toEqual({
      ok: false,
      reason: 'unknown visual property object',
    })
  })
})

// Review on #1062: a mapping missing what its type needs passed the check and
// threw later, in the fingerprint (`controlPoints.length` of undefined).
describe('rows with incomplete mappings', () => {
  const withMapping = (mapping: unknown) => {
    const stored = sharedStyleToRow(workspaceStyle())
    ;(stored.visualStyle as any)[BG] = {
      ...(stored.visualStyle as any)[BG],
      mapping,
    }
    return stored
  }

  it.each([
    ['continuous without points', { type: 'continuous', attribute: 'score' }],
    [
      'continuous without control points',
      {
        type: 'continuous',
        attribute: 'score',
        min: { value: 0, vpValue: '#000000' },
        max: { value: 1, vpValue: '#FFFFFF' },
      },
    ],
    [
      'continuous with a non-numeric point',
      {
        type: 'continuous',
        attribute: 'score',
        min: { value: 'low', vpValue: '#000000' },
        max: { value: 1, vpValue: '#FFFFFF' },
        controlPoints: [],
      },
    ],
  ])('reject %s', (_label, mapping) => {
    expect(rowToSharedStyle(withMapping(mapping)).ok).toBe(false)
  })

  // Review on #1062: deserialization turned these into an empty Map, so the
  // later check could not see the gap.
  it.each([
    ['a discrete mapping without values', { type: 'discrete', attribute: 'a' }],
    [
      'a discrete mapping with an object for values',
      { type: 'discrete', attribute: 'a', vpValueMap: {} },
    ],
  ])('reject %s', (_label, mapping) => {
    expect(rowToSharedStyle(withMapping(mapping))).toEqual({
      ok: false,
      reason:
        'nodeBackgroundColor has a discrete mapping with no vpValueMap entries',
    })
  })

  it('accept a discrete mapping with an empty entry list', () => {
    const result = rowToSharedStyle(
      withMapping({ type: 'discrete', attribute: 'a', vpValueMap: [] }),
    )
    expect(result.ok).toBe(true)
  })

  it('accept a complete passthrough mapping', () => {
    const result = rowToSharedStyle(
      withMapping({ type: 'passthrough', attribute: 'name' }),
    )
    expect(result.ok).toBe(true)
  })
})

describe('withMissingPropertiesFilled', () => {
  it('adds each absent property with its default value', () => {
    const filled = withMissingPropertiesFilled({})
    const defaults = createVisualStyle()
    for (const vpName of Object.values(VisualPropertyName)) {
      expect(filled[vpName]).toEqual(defaults[vpName])
    }
  })

  it('keeps every property that is present, even a malformed one', () => {
    const filled = withMissingPropertiesFilled({ nodeShape: 'not a property' })
    expect(filled.nodeShape).toBe('not a property')
  })

  it('returns the same object when nothing is missing', () => {
    const style = createVisualStyle() as unknown as Record<string, unknown>
    expect(withMissingPropertiesFilled(style)).toBe(style)
  })

  it('ignores inherited keys and never writes to the prototype', () => {
    const style = Object.create({ nodeShape: 'inherited' })
    const filled = withMissingPropertiesFilled(style)
    expect(Object.prototype.hasOwnProperty.call(filled, 'nodeShape')).toBe(true)
    expect(({} as Record<string, unknown>).nodeShape).toBeUndefined()
  })
})

// Every style the CX2 importer produces must survive being stored and read
// back under these checks, or a real network's style would be dropped.
describe('styles from CX2 fixtures', () => {
  const dir = path.resolve(__dirname, '../../../../test/fixtures/cx2/valid')
  const files = readdirSync(dir).filter((f) => f.endsWith('.cx2'))

  it.each(files)('round-trip the style of %s', (file) => {
    const cx = JSON.parse(readFileSync(path.join(dir, file), 'utf8'))
    const { visualStyle } = splitBypasses(
      createCyNetworkFromCx2('fixture', cx).visualStyle,
    )
    const result = rowToSharedStyle(
      sharedStyleToRow(workspaceStyle({ visualStyle })),
    )
    expect(result.ok ? 'ok' : result.reason).toBe('ok')
  })
})

// Review on #1062: a CX2 continuous mapping whose inner interval omits its
// value imports with an undefined min.vpValue. Such a style must still pass,
// fingerprint and survive storage, or it would be dropped on reload.
describe('a CX2 continuous mapping missing an inner value', () => {
  it('imports to a style that is stored and read back', () => {
    const dir = path.resolve(__dirname, '../../../../test/fixtures/cx2/valid')
    const cx = JSON.parse(
      readFileSync(path.join(dir, 'images.valid.cx2'), 'utf8'),
    )
    const vp = cx.find((a: any) => a.visualProperties).visualProperties[0]
    const map = vp.nodeMapping.NODE_BACKGROUND_COLOR.definition.map
    expect(map.length).toBeGreaterThan(2)
    delete map[1].minVPValue

    const { visualStyle } = splitBypasses(
      createCyNetworkFromCx2('fixture', cx).visualStyle,
    )
    expect((visualStyle[BG].mapping as any).min.vpValue).toBeUndefined()
    expect(styleFingerprint(visualStyle)).toEqual(expect.any(String))
    const result = rowToSharedStyle(
      sharedStyleToRow(workspaceStyle({ visualStyle })),
    )
    expect(result.ok ? 'ok' : result.reason).toBe('ok')
  })
})

describe('binding rows', () => {
  const binding: NetworkStyleBinding = {
    networkId: 'net-1',
    styleId: 'style-1',
    bypasses: {
      [BG]: new Map([
        ['n1', '#FF0000'],
        ['n2', '#00FF00'],
      ]),
    },
  }

  it('round-trip a binding', () => {
    expect(rowToBinding(bindingToRow(binding))).toEqual({
      ok: true,
      value: binding,
    })
  })

  it('leave empty bypass maps out', () => {
    const row = bindingToRow({ ...binding, bypasses: { [BG]: new Map() } })
    expect(row.bypasses).toEqual([])
  })

  const good = bindingToRow(binding)
  it.each([
    ['not an object', null],
    ['a reserved network id', { ...good, id: '__proto__' }],
    ['an empty network id', { ...good, id: '' }],
    ['an unsafe style id', { ...good, styleId: 'constructor' }],
    ['bypasses that are not a list', { ...good, bypasses: {} }],
    ['an unknown visual property', { ...good, bypasses: [['nope', []]] }],
    ['a malformed entry', { ...good, bypasses: [['nodeShape']] }],
    ['values that are not a list', { ...good, bypasses: [[BG, {}]] }],
    ['a malformed pair', { ...good, bypasses: [[BG, [['n1']]]] }],
    [
      'an element id that is not text',
      { ...good, bypasses: [[BG, [[1, 'x']]]] },
    ],
  ])('reject %s', (_label, input) => {
    expect(rowToBinding(input).ok).toBe(false)
  })
})
