// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  FALLBACK_STYLE_ID,
  NetworkStyleBinding,
  SharedStyle,
  VisualPropertyName,
} from '../../../models/VisualStyleModel'
import { createVisualStyle } from '../../../models/VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '../../../models/VisualStyleModel/impl/visualStyleImpl'
import {
  bindingToRow,
  rowToBinding,
  rowToSharedStyle,
  sharedStyleToRow,
} from './sharedStyleRows'

const BG = VisualPropertyName.NodeBackgroundColor

const workspaceStyle = (overrides: Partial<SharedStyle> = {}): SharedStyle => ({
  id: 'style-1',
  name: 'Mine',
  kind: 'workspace',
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
