import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'

import { ValueTypeName } from '../../../models/TableModel'
import {
  FALLBACK_STYLE_ID,
  IncomingStyle,
  VisualPropertyName,
  VisualStyle,
} from '../../../models/VisualStyleModel'
import { PRESET_VISUAL_STYLES } from '../../../models/VisualStyleModel/impl/presetVisualStyles'
import { isBuiltinEdited } from '../../../models/VisualStyleModel/impl/sharedStyleImpl'
import { createVisualStyle } from '../../../models/VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '../../../models/VisualStyleModel/impl/visualStyleImpl'
import { MappingFunctionType } from '../../../models/VisualStyleModel/VisualMappingFunction'
import { VisualPropertyValueTypeName } from '../../../models/VisualStyleModel/VisualPropertyValueTypeName'
import {
  getNetworksUsingStyle,
  getStylesOnlyUsedBy,
  getStyleUsage,
  useSharedStyleStore,
} from './SharedStyleStore'
import { useWorkspaceStore } from './WorkspaceStore'

const BG = VisualPropertyName.NodeBackgroundColor

const red = (vs: VisualStyle = createVisualStyle()): VisualStyle =>
  VisualStyleImpl.setDefault(vs, BG, '#FF0000')

const withBypass = (vs: VisualStyle, ids: string[], value: string) =>
  VisualStyleImpl.setBypass(vs, BG, ids, value)

const fromCx2 = (
  visualStyle: VisualStyle,
  extra: Partial<IncomingStyle> = {},
): IncomingStyle => ({ visualStyle, fromCx2: true, ...extra })

const setup = () => renderHook(() => useSharedStyleStore())

const workspaceStyles = () =>
  Object.values(useSharedStyleStore.getState().styles).filter(
    (style) => style.kind === 'workspace',
  )

describe('SharedStyleStore', () => {
  beforeEach(() => {
    act(() => {
      useSharedStyleStore.getState().deleteAll()
    })
  })

  describe('registry', () => {
    it('starts with the built-in presets and no workspace styles', () => {
      const { result } = setup()
      expect(Object.keys(result.current.styles)).toEqual(
        PRESET_VISUAL_STYLES.map((preset) => preset.id),
      )
      expect(result.current.styles[FALLBACK_STYLE_ID].name).toBe('Minimal')
      expect(workspaceStyles()).toHaveLength(0)
    })

    it('binds a network with no style to Minimal', () => {
      const { result } = setup()
      let styleId = ''
      act(() => {
        styleId = result.current.bindNetworkStyle('n1')!
      })
      expect(styleId).toBe(FALLBACK_STYLE_ID)
      expect(result.current.bindings.n1.styleId).toBe(FALLBACK_STYLE_ID)
      expect(result.current.visualStyles.n1).toBe(
        result.current.styles[FALLBACK_STYLE_ID].visualStyle,
      )
    })
  })

  describe('sharing', () => {
    it('restyles every network bound to an edited style', () => {
      const { result } = setup()
      act(() => {
        const id = result.current.createStyle('Shared', createVisualStyle())
        result.current.bindNetworkStyle('a')
        result.current.bindNetworkStyle('b')
        result.current.bindNetworkStyle('c')
        result.current.assignStyle('a', id)
        result.current.assignStyle('b', id)
      })
      act(() => {
        result.current.setDefault('a', BG, '#123456')
      })
      const styleId = result.current.bindings.a.styleId
      expect(result.current.styles[styleId].visualStyle[BG].defaultValue).toBe(
        '#123456',
      )
      expect(result.current.visualStyles.a[BG].defaultValue).toBe('#123456')
      expect(result.current.visualStyles.b[BG].defaultValue).toBe('#123456')
      // c is on Minimal and keeps its colour.
      expect(result.current.visualStyles.c[BG].defaultValue).toBe(
        result.current.styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue,
      )
      expect(getNetworksUsingStyle(result.current, styleId).sort()).toEqual([
        'a',
        'b',
      ])
    })

    it('fans mapping edits out too', () => {
      const { result } = setup()
      act(() => {
        result.current.bindNetworkStyle('a')
        result.current.bindNetworkStyle('b')
        result.current.createMapping(
          'a',
          BG,
          result.current.styles[FALLBACK_STYLE_ID].visualStyle[BG].type,
          MappingFunctionType.Discrete,
          'type',
          ValueTypeName.String,
          [],
        )
      })
      act(() => {
        result.current.setDiscreteMappingValue('a', BG, ['protein'], '#00FF00')
      })
      const mapping: any = result.current.visualStyles.b[BG].mapping
      expect(mapping?.vpValueMap.get('protein')).toBe('#00FF00')
    })

    it.each([
      [MappingFunctionType.Discrete, ValueTypeName.Boolean],
      [MappingFunctionType.Continuous, ValueTypeName.Integer],
      [MappingFunctionType.Passthrough, ValueTypeName.Boolean],
    ])('records the column type of a new %s mapping', (mappingType, type) => {
      const { result } = setup()
      act(() => {
        result.current.bindNetworkStyle('a')
        result.current.createMapping(
          'a',
          'nodeWidth',
          result.current.styles[FALLBACK_STYLE_ID].visualStyle.nodeWidth.type,
          mappingType,
          'col',
          type,
          [1, 2, 3],
        )
      })

      expect(
        result.current.visualStyles.a.nodeWidth.mapping?.attributeType,
      ).toBe(type)
    })

    it('keeps bypasses per network and out of the shared style', () => {
      const { result } = setup()
      act(() => {
        result.current.bindNetworkStyle('a')
        result.current.bindNetworkStyle('b')
        result.current.setBypass('a', BG, ['n1'], '#FF0000')
      })
      const shared = result.current.styles[FALLBACK_STYLE_ID].visualStyle
      expect(shared[BG].bypassMap.size).toBe(0)
      expect(result.current.visualStyles.a[BG].bypassMap.get('n1')).toBe(
        '#FF0000',
      )
      expect(result.current.visualStyles.b[BG].bypassMap.size).toBe(0)
      // Unbypassed properties are the shared style's own objects.
      expect(result.current.visualStyles.a.nodeShape).toBe(shared.nodeShape)

      act(() => {
        result.current.deleteBypass('a', BG, ['n1'])
      })
      expect(result.current.bindings.a.bypasses[BG]).toBeUndefined()
      expect(result.current.visualStyles.a).toBe(shared)
    })

    it('replaces a whole bypass map', () => {
      const { result } = setup()
      act(() => {
        result.current.bindNetworkStyle('a')
        result.current.setBypassMap('a', BG, new Map([['x', '#000000']]))
      })
      expect(result.current.bindings.a.bypasses[BG]?.get('x')).toBe('#000000')
    })

    // Lookups must not find inherited members: `styles.constructor` is
    // Object, and `bindings.toString` a function.
    it('treats inherited keys as unknown ids', () => {
      const { result } = setup()
      act(() => {
        result.current.bindNetworkStyle('n')
      })
      for (const key of ['constructor', 'toString', 'hasOwnProperty']) {
        act(() => {
          expect(result.current.assignStyle('n', key)).toBe(false)
          expect(result.current.assignStyle(key, FALLBACK_STYLE_ID)).toBe(false)
          expect(result.current.renameStyle(key, 'X')).toBeUndefined()
          expect(result.current.deleteStyle(key)).toBeUndefined()
          expect(result.current.duplicateStyle(key)).toBeUndefined()
          expect(result.current.resetBuiltinStyle(key)).toBe(false)
          expect(result.current.deleteUnusedStyles([key])).toEqual([])
          expect(result.current.bindNetworkLike('copy', key)).toBe(false)
          result.current.setDefault(key, BG, '#123456')
          result.current.setBypass(key, BG, ['n1'], '#123456')
        })
      }
      expect(result.current.bindings.n.styleId).toBe(FALLBACK_STYLE_ID)
      expect(Object.keys(result.current.bindings)).toEqual(['n'])
      expect(
        result.current.styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue,
      ).not.toBe('#123456')
    })

    it('refuses network ids that cannot key a record', () => {
      const { result } = setup()
      act(() => {
        result.current.bindNetworkStyle('src')
      })
      for (const key of ['__proto__', 'constructor', 'prototype', '']) {
        act(() => {
          expect(result.current.bindNetworkStyle(key)).toBeUndefined()
          expect(result.current.bindNetworkLike(key, 'src')).toBe(false)
        })
      }
      expect(Object.keys(result.current.bindings)).toEqual(['src'])
      expect(Object.getPrototypeOf(result.current.bindings)).toBe(
        Object.prototype,
      )
    })

    it('ignores edits for a network with no binding', () => {
      const { result } = setup()
      const before = result.current.styles
      act(() => {
        result.current.setDefault('nobody', BG, '#123456')
        result.current.setBypass('nobody', BG, ['n1'], '#123456')
      })
      expect(result.current.styles).toBe(before)
      expect(result.current.bindings).toEqual({})
    })
  })

  describe('styles arriving from CX2', () => {
    it('get a generic name that is not "Default" when they have none', () => {
      const { result } = setup()
      let id = ''
      act(() => {
        id = result.current.bindNetworkStyle('a', fromCx2(red()))!
      })
      expect(result.current.styles[id].name).toBe('Imported Style')
    })

    it('merge into one style when identical, ignoring names and bypasses', () => {
      const { result } = setup()
      let first = ''
      let second = ''
      act(() => {
        first = result.current.bindNetworkStyle(
          'a',
          fromCx2(withBypass(red(), ['1'], '#111111'), { name: 'Default' }),
        )!
        second = result.current.bindNetworkStyle(
          'b',
          fromCx2(withBypass(red(), ['2'], '#222222'), { name: 'Other' }),
        )!
      })
      expect(second).toBe(first)
      expect(workspaceStyles()).toHaveLength(1)
      expect(result.current.styles[first].name).toBe('Default')
      expect(result.current.visualStyles.a[BG].bypassMap.get('1')).toBe(
        '#111111',
      )
      expect(result.current.visualStyles.b[BG].bypassMap.get('2')).toBe(
        '#222222',
      )
      expect(result.current.visualStyles.a[BG].bypassMap.has('2')).toBe(false)
    })

    it('merge into a style created in the app', () => {
      const { result } = setup()
      let created = ''
      let bound = ''
      act(() => {
        created = result.current.createStyle('Big Nodes', red())
        bound = result.current.bindNetworkStyle('x', fromCx2(red()))!
      })
      expect(bound).toBe(created)
    })

    it('merge into a built-in they equal', () => {
      const { result } = setup()
      const minimal = PRESET_VISUAL_STYLES.find(
        (preset) => preset.id === FALLBACK_STYLE_ID,
      )!.visualStyle
      let bound = ''
      act(() => {
        bound = result.current.bindNetworkStyle(
          'x',
          fromCx2(minimal, { name: 'Minimal' }),
        )!
      })
      expect(bound).toBe(FALLBACK_STYLE_ID)
      expect(workspaceStyles()).toHaveLength(0)
    })

    it('prefer the style the CX2 names when several match', () => {
      const { result } = setup()
      let younger = ''
      let bound = ''
      act(() => {
        result.current.createStyle('Old', red())
        younger = result.current.createStyle('Young', red())
        bound = result.current.bindNetworkStyle(
          'x',
          fromCx2(red(), { styleId: younger }),
        )!
      })
      expect(bound).toBe(younger)
    })

    it('become a new style with a unique name when nothing matches', () => {
      const { result } = setup()
      let a = ''
      let b = ''
      act(() => {
        a = result.current.bindNetworkStyle(
          'a',
          fromCx2(red(), { name: 'Default' }),
        )!
        b = result.current.bindNetworkStyle(
          'b',
          fromCx2(createVisualStyle(), { name: 'default' }),
        )!
      })
      expect(a).not.toBe(b)
      expect(result.current.styles[b].name).toBe('default 2')
    })

    it('keep the CX2 style id when it is free and safe', () => {
      const { result } = setup()
      let kept = ''
      let unsafe = ''
      let taken = ''
      act(() => {
        kept = result.current.bindNetworkStyle(
          'a',
          fromCx2(red(), { styleId: 'style-123' }),
        )!
        unsafe = result.current.registerStyle(
          fromCx2(createVisualStyle(), { styleId: '__proto__' }),
        )
        taken = result.current.registerStyle(
          fromCx2(
            VisualStyleImpl.setDefault(createVisualStyle(), BG, '#ABCDEF'),
            { styleId: FALLBACK_STYLE_ID },
          ),
        )
      })
      expect(kept).toBe('style-123')
      expect(unsafe).not.toBe('__proto__')
      expect(taken).not.toBe(FALLBACK_STYLE_ID)
      expect(Object.getPrototypeOf(result.current.styles)).toBe(
        Object.prototype,
      )
    })

    it('do not merge when a bypassed chart slot has a different size default', () => {
      const { result } = setup()
      const chart: any = {
        type: 'image',
        name: 'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
        properties: { url: 'https://example.org/a.png' },
      }
      const sized = (size: number) =>
        VisualStyleImpl.setBypass(
          VisualStyleImpl.setDefault(
            createVisualStyle(),
            VisualPropertyName.NodeImageChartSize1,
            size,
          ),
          VisualPropertyName.NodeImageChart1,
          ['n1'],
          chart,
        )
      let a = ''
      let b = ''
      let c = ''
      act(() => {
        a = result.current.bindNetworkStyle('a', fromCx2(sized(30)))!
        b = result.current.bindNetworkStyle('b', fromCx2(sized(80)))!
        c = result.current.bindNetworkStyle('c', fromCx2(sized(30)))!
      })
      expect(b).not.toBe(a)
      expect(c).toBe(a)
      expect(
        result.current.visualStyles.b[VisualPropertyName.NodeImageChartSize1]
          .defaultValue,
      ).toBe(80)
    })

    it('do not merge when unmatched mapping values would render differently', () => {
      const { result } = setup()
      const mapped = (vs: VisualStyle) =>
        VisualStyleImpl.createDiscreteMapping(
          vs,
          BG,
          'type',
          ValueTypeName.String,
        )
      // Mapping made on black, default then set to red: unmatched = black.
      const blackFallback = VisualStyleImpl.setDefault(
        mapped(VisualStyleImpl.setDefault(createVisualStyle(), BG, '#000000')),
        BG,
        '#FF0000',
      )
      let existing = ''
      let bound = ''
      act(() => {
        existing = result.current.createStyle('Black fallback', blackFallback)
        bound = result.current.bindNetworkStyle('x', fromCx2(mapped(red())))!
      })
      expect(bound).not.toBe(existing)
    })

    it('do not merge when a continuous mapping boundary differs', () => {
      const { result } = setup()
      // Lower boundary colour minColor; the CX2 aspect does not write it.
      const continuous = (minColor: string) =>
        VisualStyleImpl.setContinuousMappingValues(
          VisualStyleImpl.createContinuousMapping(
            createVisualStyle(),
            BG,
            VisualPropertyValueTypeName.Color,
            'score',
            [0, 10],
          ),
          BG,
          { value: 0, vpValue: minColor, inclusive: true },
          { value: 10, vpValue: '#0000FF', inclusive: true },
          [
            { value: 0, vpValue: '#000000', inclusive: true },
            { value: 10, vpValue: '#0000FF', inclusive: true },
          ],
          '#FFFFFF',
          '#FFFFFF',
        )
      let a = ''
      let b = ''
      let c = ''
      act(() => {
        a = result.current.bindNetworkStyle(
          'a',
          fromCx2(continuous('#FF0000')),
        )!
        b = result.current.bindNetworkStyle(
          'b',
          fromCx2(continuous('#00FF00')),
        )!
        c = result.current.bindNetworkStyle(
          'c',
          fromCx2(continuous('#FF0000')),
        )!
      })
      expect(b).not.toBe(a)
      expect(c).toBe(a)
    })

    // A registered style's bypasses are dropped, so they must not decide the
    // match either (review on #1061).
    it('are registered by their own content, not by bypasses they drop', () => {
      const { result } = setup()
      const chart: any = {
        type: 'image',
        name: 'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
        properties: { url: 'https://example.org/a.png' },
      }
      const sized = (size: number) =>
        VisualStyleImpl.setDefault(
          createVisualStyle(),
          VisualPropertyName.NodeImageChartSize1,
          size,
        )
      let existing = ''
      let registered = ''
      act(() => {
        // Same Size: a non-default Size is part of the style's CX2 export
        // whether or not the slot has a chart, so only the bypass differs.
        existing = result.current.createStyle('Size 30', sized(30))
        registered = result.current.registerStyle(
          fromCx2(
            VisualStyleImpl.setBypass(
              sized(30),
              VisualPropertyName.NodeImageChart1,
              ['n1'],
              chart,
            ),
          ),
        )
      })
      expect(registered).toBe(existing)
    })

    it('can be registered without binding a network', () => {
      const { result } = setup()
      let id = ''
      act(() => {
        id = result.current.registerStyle(fromCx2(red(), { name: 'Inactive' }))
      })
      expect(result.current.styles[id].name).toBe('Inactive')
      expect(getNetworksUsingStyle(result.current, id)).toEqual([])
    })
  })

  describe('styles created in the app', () => {
    it('never merge, even when identical', () => {
      const { result } = setup()
      act(() => {
        result.current.createStyle('A', red())
        result.current.createStyle('A', red())
      })
      expect(workspaceStyles().map((s) => s.name)).toEqual(['A', 'A 2'])
    })

    it('drop bypasses', () => {
      const { result } = setup()
      let id = ''
      act(() => {
        id = result.current.createStyle('B', withBypass(red(), ['1'], '#000'))
      })
      expect(result.current.styles[id].visualStyle[BG].bypassMap.size).toBe(0)
    })

    it('store an empty Map for a bypassMap that is missing or not a Map', () => {
      const { result } = setup()
      // A JSON round trip turns every Map into {}; an app may also omit it
      const plain = JSON.parse(JSON.stringify(red())) as Record<string, any>
      delete plain[BG].bypassMap
      let id = ''
      act(() => {
        id = result.current.createStyle('Plain', plain as VisualStyle)
      })
      for (const vp of Object.values(result.current.styles[id].visualStyle)) {
        expect(vp.bypassMap).toBeInstanceOf(Map)
        expect(vp.bypassMap.size).toBe(0)
      }
      // A later CX2 import fingerprints the stored style and must not throw
      act(() => {
        result.current.bindNetworkStyle('x', fromCx2(red()))
      })
      expect(result.current.bindings.x).toBeDefined()
    })

    it('duplicate under a new name', () => {
      const { result } = setup()
      let copy: string | undefined
      act(() => {
        copy = result.current.duplicateStyle(FALLBACK_STYLE_ID)
      })
      expect(result.current.styles[copy!].name).toBe('Copy of Minimal')
      expect(result.current.styles[copy!].kind).toBe('workspace')
      expect(result.current.duplicateStyle('missing')).toBeUndefined()
    })
  })

  describe('assigning', () => {
    it('keeps the network bypasses and reports no-ops', () => {
      const { result } = setup()
      let id = ''
      let changed = false
      act(() => {
        id = result.current.createStyle('Target', red())
        result.current.bindNetworkStyle('a')
        result.current.setBypass('a', BG, ['n1'], '#00FF00')
        changed = result.current.assignStyle('a', id)
      })
      expect(changed).toBe(true)
      expect(result.current.visualStyles.a[BG].defaultValue).toBe('#FF0000')
      expect(result.current.visualStyles.a[BG].bypassMap.get('n1')).toBe(
        '#00FF00',
      )
      expect(result.current.assignStyle('a', id)).toBe(false)
      expect(result.current.assignStyle('a', 'missing')).toBe(false)
      expect(result.current.assignStyle('nobody', id)).toBe(false)
    })

    it('shares the source network style with a copy', () => {
      const { result } = setup()
      act(() => {
        result.current.bindNetworkStyle('src')
        result.current.setBypass('src', BG, ['keep', 'drop'], '#00FF00')
        result.current.bindNetworkLike('copy', 'src', new Set(['keep']))
      })
      expect(result.current.bindings.copy.styleId).toBe(FALLBACK_STYLE_ID)
      const bypass = result.current.bindings.copy.bypasses[BG]
      expect(bypass?.has('keep')).toBe(true)
      expect(bypass?.has('drop')).toBe(false)
      expect(result.current.bindNetworkLike('x', 'unknown')).toBe(false)
    })

    it('keeps the style when a network is unbound', () => {
      const { result } = setup()
      let id = ''
      act(() => {
        id = result.current.bindNetworkStyle('a', fromCx2(red()))!
        result.current.unbindNetwork('a')
      })
      expect(result.current.bindings.a).toBeUndefined()
      expect(result.current.visualStyles.a).toBeUndefined()
      expect(result.current.styles[id]).toBeDefined()
    })
  })

  describe('renaming and deleting', () => {
    it('refuses to rename or delete a built-in', () => {
      const { result } = setup()
      act(() => {
        expect(
          result.current.renameStyle(FALLBACK_STYLE_ID, 'Other'),
        ).toBeUndefined()
        expect(result.current.deleteStyle(FALLBACK_STYLE_ID)).toBeUndefined()
      })
      expect(result.current.styles[FALLBACK_STYLE_ID].name).toBe('Minimal')
    })

    it('renames to a unique name and refuses an empty one', () => {
      const { result } = setup()
      let id = ''
      act(() => {
        id = result.current.createStyle('Mine', red())
      })
      act(() => {
        expect(result.current.renameStyle(id, 'minimal')).toBe('minimal 2')
        expect(result.current.renameStyle(id, '   ')).toBeUndefined()
      })
      expect(result.current.styles[id].name).toBe('minimal 2')
    })

    it('moves the networks of a deleted style to Minimal, keeping bypasses', () => {
      const { result } = setup()
      let id = ''
      let rebound: string[] | undefined
      act(() => {
        id = result.current.createStyle('Doomed', red())
        result.current.bindNetworkStyle('a')
        result.current.bindNetworkStyle('b')
        result.current.assignStyle('a', id)
        result.current.assignStyle('b', id)
        result.current.setBypass('a', BG, ['n1'], '#00FF00')
      })
      act(() => {
        rebound = result.current.deleteStyle(id)
      })
      expect(rebound?.sort()).toEqual(['a', 'b'])
      expect(result.current.styles[id]).toBeUndefined()
      expect(result.current.bindings.a.styleId).toBe(FALLBACK_STYLE_ID)
      expect(result.current.visualStyles.a[BG].bypassMap.get('n1')).toBe(
        '#00FF00',
      )
      expect(result.current.visualStyles.b).toBe(
        result.current.styles[FALLBACK_STYLE_ID].visualStyle,
      )
    })

    it('deletes only unused workspace styles', () => {
      const { result } = setup()
      let used = ''
      let unused = ''
      let deleted: string[] = []
      act(() => {
        used = result.current.bindNetworkStyle('a', fromCx2(red()))!
        unused = result.current.createStyle('Unused', createVisualStyle())
      })
      act(() => {
        deleted = result.current.deleteUnusedStyles([
          used,
          unused,
          FALLBACK_STYLE_ID,
          'missing',
        ])
      })
      expect(deleted).toEqual([unused])
      let again: string[] = []
      let twice = ''
      act(() => {
        twice = result.current.createStyle('Twice', createVisualStyle())
      })
      act(() => {
        again = result.current.deleteUnusedStyles([twice, twice])
      })
      expect(again).toEqual([twice])
      expect(result.current.styles[used]).toBeDefined()
      expect(result.current.styles[FALLBACK_STYLE_ID]).toBeDefined()
    })
  })

  // #1070
  describe('favorites', () => {
    const state = () => useSharedStyleStore.getState()

    it('marks a workspace style a favorite and back, in place', () => {
      let styleId = ''
      act(() => {
        styleId = state().createStyle('Mine', red())
        state().bindNetworkStyle('a')
        state().assignStyle('a', styleId)
      })
      const visualStyle = state().styles[styleId].visualStyle
      let added = false
      act(() => {
        added = state().setFavorite(styleId, true)
      })
      expect(added).toBe(true)
      expect(state().styles[styleId].favorite).toBe(true)
      // Nothing copied: same content, same networks
      expect(state().styles[styleId].visualStyle).toBe(visualStyle)
      expect(state().bindings.a.styleId).toBe(styleId)
      expect(workspaceStyles()).toHaveLength(1)

      act(() => {
        state().setFavorite(styleId, false)
      })
      expect(state().styles[styleId].favorite).toBeFalsy()
    })

    // #1072: an ordinary style belongs to the workspace it is in
    it('forgets that a favorite was carried over once it is not one', () => {
      let styleId = ''
      act(() => {
        styleId = state().createStyle('Mine', red())
        state().applyStoredStyle(styleId, {
          ...state().styles[styleId],
          favorite: true,
          carriedOver: true,
        })
        state().setFavorite(styleId, false)
        state().setFavorite(styleId, true)
      })
      expect(state().styles[styleId].favorite).toBe(true)
      expect('carriedOver' in state().styles[styleId]).toBe(false)
    })

    it('changes nothing when the style already is, or is not, a favorite', () => {
      let styleId = ''
      act(() => {
        styleId = state().createStyle('Mine', red())
      })
      const before = state().styles[styleId]
      let result = false
      act(() => {
        result = state().setFavorite(styleId, false)
      })
      expect(result).toBe(true)
      expect(state().styles[styleId]).toBe(before)
    })

    it('refuses built-ins and unknown styles', () => {
      let builtin = true
      let unknown = true
      act(() => {
        builtin = state().setFavorite(FALLBACK_STYLE_ID, true)
        unknown = state().setFavorite('nope', true)
      })
      expect(builtin).toBe(false)
      expect(unknown).toBe(false)
      expect(state().styles[FALLBACK_STYLE_ID].favorite).toBeUndefined()
    })

    it('duplicates a favorite as a plain workspace style', () => {
      let copy: string | undefined
      act(() => {
        const styleId = state().createStyle('Mine', red())
        state().setFavorite(styleId, true)
        copy = state().duplicateStyle(styleId)
      })
      expect(state().styles[copy!].favorite).toBeFalsy()
    })

    it('never deletes a favorite as unused', () => {
      let styleId = ''
      act(() => {
        styleId = state().createStyle('Mine', red())
        state().setFavorite(styleId, true)
      })
      let deleted: string[] = []
      act(() => {
        deleted = state().deleteUnusedStyles([styleId])
      })
      expect(deleted).toEqual([])
      expect(state().styles[styleId]).toBeDefined()
    })
  })

  describe('built-ins', () => {
    it('can be edited and reset, restyling their networks', () => {
      const { result } = setup()
      const original =
        result.current.styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue
      act(() => {
        result.current.bindNetworkStyle('a')
        result.current.setDefault('a', BG, '#123456')
      })
      expect(result.current.visualStyles.a[BG].defaultValue).toBe('#123456')
      act(() => {
        expect(result.current.resetBuiltinStyle(FALLBACK_STYLE_ID)).toBe(true)
      })
      expect(result.current.visualStyles.a[BG].defaultValue).toBe(original)
      // The shared preset catalogue is never mutated.
      expect(
        PRESET_VISUAL_STYLES.find((p) => p.id === FALLBACK_STYLE_ID)!
          .visualStyle[BG].defaultValue,
      ).toBe(original)
    })

    it('refuses to reset a workspace style', () => {
      const { result } = setup()
      let id = ''
      act(() => {
        id = result.current.createStyle('W', red())
      })
      expect(result.current.resetBuiltinStyle(id)).toBe(false)
    })
  })

  it('deleteAll restores the built-ins and forgets everything else', () => {
    const { result } = setup()
    act(() => {
      result.current.bindNetworkStyle('a')
      result.current.setDefault('a', BG, '#123456')
      result.current.createStyle('W', red())
    })
    act(() => {
      result.current.deleteAll()
    })
    expect(workspaceStyles()).toHaveLength(0)
    expect(result.current.bindings).toEqual({})
    expect(
      result.current.styles[FALLBACK_STYLE_ID].visualStyle[BG].defaultValue,
    ).not.toBe('#123456')
  })

  // #1060, plan §4.6: a style change changes the CX2 of every network using
  // it, so Save Workspace has to upload them all
  describe('marking the networks that use a changed style modified', () => {
    const modified = (networkId: string) =>
      useWorkspaceStore.getState().workspace.networkModified[networkId]
    let shared: string
    let other: string

    beforeEach(() => {
      act(() => {
        useWorkspaceStore.setState({
          workspace: {
            ...useWorkspaceStore.getState().workspace,
            networkIds: ['a', 'b', 'c', 'd'],
            networkModified: {},
          },
        })
        const store = useSharedStyleStore.getState()
        shared = store.bindNetworkStyle('a', {
          visualStyle: red(),
          fromCx2: false,
        })!
        store.bindNetworkLike('b', 'a')
        store.bindNetworkLike('c', 'a')
        // Not a workspace network: a Hierarchy Viewer subnetwork
        store.bindNetworkLike('sub', 'a')
        other = store.bindNetworkStyle('d', {
          visualStyle: createVisualStyle(),
          fromCx2: false,
        })!
      })
    })

    it('marks the other workspace networks on the style after an edit', () => {
      // Review on #1064: one workspace write however many networks it marks
      let writes = 0
      const unsubscribe = useWorkspaceStore.subscribe(
        (state) => state.workspace,
        () => {
          writes += 1
        },
      )
      act(() => {
        useSharedStyleStore.getState().setDefault('a', BG, '#00FF00')
      })
      unsubscribe()
      expect(writes).toBe(1)
      expect(modified('b')).toBe(true)
      expect(modified('c')).toBe(true)
      // The network the edit came through is marked by its caller (postEdit)
      expect(modified('a')).toBeUndefined()
      expect(modified('d')).toBeUndefined()
      expect(modified('sub')).toBeUndefined()
    })

    // Review on #1064: lodash's isEqual took Map { A => B } for Map { B => A },
    // so this real edit was dropped as a no-op
    it('applies an edit that swaps a mapping key and value', () => {
      const discrete = (entries: Array<[string, string]>) => ({
        type: MappingFunctionType.Discrete,
        attribute: 'name',
        visualPropertyType: VisualPropertyValueTypeName.String,
        defaultValue: '',
        vpValueMap: new Map(entries),
      })
      act(() => {
        useSharedStyleStore
          .getState()
          .setMapping(
            'a',
            VisualPropertyName.NodeLabel,
            discrete([['A', 'B']]) as any,
          )
      })
      act(() => {
        useSharedStyleStore
          .getState()
          .setMapping(
            'a',
            VisualPropertyName.NodeLabel,
            discrete([['B', 'A']]) as any,
          )
      })
      const mapping = useSharedStyleStore.getState().visualStyles.a[
        VisualPropertyName.NodeLabel
      ].mapping as unknown as { vpValueMap: Map<string, string> }
      expect([...mapping.vpValueMap]).toEqual([['B', 'A']])
    })

    it('marks nothing for an edit that changes nothing', () => {
      act(() => {
        useSharedStyleStore.getState().setDefault('a', BG, '#FF0000')
      })
      expect(useWorkspaceStore.getState().workspace.networkModified).toEqual({})
    })

    it('marks every user on a rename, and nothing when the name stays', () => {
      act(() => {
        useSharedStyleStore.getState().renameStyle(shared, 'Renamed')
      })
      expect([modified('a'), modified('b'), modified('c')]).toEqual([
        true,
        true,
        true,
      ])
      expect(modified('d')).toBeUndefined()

      act(() => {
        useWorkspaceStore.setState({
          workspace: {
            ...useWorkspaceStore.getState().workspace,
            networkModified: {},
          },
        })
        useSharedStyleStore.getState().renameStyle(shared, 'Renamed')
      })
      expect(useWorkspaceStore.getState().workspace.networkModified).toEqual({})
    })

    it('marks the users of a built-in on a reset only when it was edited', () => {
      const dark = 'preset-dark'
      act(() => {
        useSharedStyleStore.getState().assignStyle('d', dark)
        useSharedStyleStore.getState().resetBuiltinStyle(dark)
      })
      expect(modified('d')).toBeUndefined()

      act(() => {
        useSharedStyleStore.getState().setDefault('d', BG, '#123456')
        useSharedStyleStore.getState().resetBuiltinStyle(dark)
      })
      expect(modified('d')).toBe(true)
    })

    it("marks nothing for another tab's change", () => {
      const stored = {
        ...useSharedStyleStore.getState().styles[other],
        visualStyle: red(),
      }
      act(() => {
        useSharedStyleStore.getState().applyStoredStyle(other, stored)
      })
      expect(useWorkspaceStore.getState().workspace.networkModified).toEqual({})
    })
  })

  // #1060 phase 6: usage counts, the styles a removal leaves unused, and
  // whether a built-in can be reset
  describe('usage helpers', () => {
    let shared: string
    let solo: string
    beforeEach(() => {
      act(() => {
        const store = useSharedStyleStore.getState()
        shared = store.bindNetworkStyle('a', {
          visualStyle: red(),
          fromCx2: false,
        })!
        store.bindNetworkLike('b', 'a')
        store.bindNetworkLike('a_42', 'a') // Hierarchy Viewer subnetwork
        solo = store.bindNetworkStyle('c', {
          visualStyle: createVisualStyle(),
          fromCx2: false,
        })!
        store.createStyle('Unused', createVisualStyle())
      })
    })
    const state = () => useSharedStyleStore.getState()

    it('counts workspace networks only', () => {
      const usage = getStyleUsage(state(), ['a', 'b', 'c'])
      expect(usage[shared]).toBe(2)
      expect(usage[solo]).toBe(1)
      expect(Object.keys(usage)).toHaveLength(2)
    })

    it('finds the styles only the removed networks use', () => {
      const workspace = ['a', 'b', 'c']
      expect(getStylesOnlyUsedBy(state(), ['c'], workspace)).toEqual([solo])
      // b still uses a's style; the unused style was unused already
      expect(getStylesOnlyUsedBy(state(), ['a'], workspace)).toEqual([])
      expect(getStylesOnlyUsedBy(state(), ['a', 'b'], workspace)).toEqual([
        shared,
      ])
    })

    it('never offers a built-in', () => {
      act(() => {
        state().assignStyle('c', FALLBACK_STYLE_ID)
      })
      expect(getStylesOnlyUsedBy(state(), ['c'], ['a', 'b', 'c'])).toEqual([])
    })

    // #1070: a favorite is kept on purpose, like a built-in
    it('never offers a favorite', () => {
      act(() => {
        state().setFavorite(solo, true)
      })
      expect(getStylesOnlyUsedBy(state(), ['c'], ['a', 'b', 'c'])).toEqual([])
    })

    it('tells an edited built-in from an unchanged one', () => {
      const minimal = () => state().styles[FALLBACK_STYLE_ID]
      expect(isBuiltinEdited(minimal())).toBe(false)
      act(() => {
        state().assignStyle('c', FALLBACK_STYLE_ID)
        state().setDefault('c', BG, '#123456')
      })
      expect(isBuiltinEdited(minimal())).toBe(true)
      expect(isBuiltinEdited(state().styles[shared])).toBe(false)
    })
  })
})
