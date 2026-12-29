/**
 * The options that belong to a shared style, not to a network (#1155): Lock
 * node width and height, Edge color to arrows, Lock Size to Node.
 */
import { beforeEach, describe, expect, it } from 'vitest'

import {
  FALLBACK_STYLE_ID,
  IncomingStyle,
  StyleDependencies,
  VisualPropertyName,
} from '../../../models/VisualStyleModel'
import {
  createBuiltinStyles,
  isBuiltinEdited,
} from '../../../models/VisualStyleModel/impl/sharedStyleImpl'
import { DEFAULT_STYLE_DEPENDENCIES } from '../../../models/VisualStyleModel/impl/styleDependenciesImpl'
import { createVisualStyle } from '../../../models/VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '../../../models/VisualStyleModel/impl/visualStyleImpl'
import {
  bindStylesOfCyNetwork,
  bindToStyleOf,
  withBoundStyle,
} from './registerNetworkStyle'
import { getStyleDependencies, useSharedStyleStore } from './SharedStyleStore'
import { getVisualStyleSetSnapshot } from './VisualStyleStore'
import { useWorkspaceStore } from './WorkspaceStore'

const store = () => useSharedStyleStore.getState()
const of = (networkId: string) => getStyleDependencies(store(), networkId)
const LOCKED: StyleDependencies = {
  ...DEFAULT_STYLE_DEPENDENCIES,
  nodeSizeLocked: true,
}
const FLIPPED: StyleDependencies = {
  nodeSizeLocked: true,
  arrowColorMatchesEdge: true,
  nodeCustomGraphicsSizeSync: false,
}

const fromCx2 = (dependencies?: StyleDependencies): IncomingStyle => ({
  visualStyle: createVisualStyle(),
  fromCx2: true,
  dependencies,
})

const modified = () =>
  useWorkspaceStore.getState().workspace.networkModified ?? {}

describe('style dependencies', () => {
  beforeEach(() => {
    store().deleteAll()
    useWorkspaceStore.setState({
      workspace: {
        ...useWorkspaceStore.getState().workspace,
        networkIds: ['a', 'b', 'c'],
        networkModified: {},
      },
    })
  })

  it('start with the defaults, also for a network with no style', () => {
    store().bindNetworkStyle('a')
    expect(of('a')).toEqual(DEFAULT_STYLE_DEPENDENCIES)
    expect(of('unknown')).toEqual(DEFAULT_STYLE_DEPENDENCIES)
    expect(of('constructor')).toEqual(DEFAULT_STYLE_DEPENDENCIES)
  })

  it('change for every network on the style, and mark the others modified', () => {
    const id = store().createStyle('Shared', createVisualStyle())
    for (const networkId of ['a', 'b', 'c']) store().bindNetworkStyle(networkId)
    store().assignStyle('a', id)
    store().assignStyle('b', id)

    store().setStyleDependencies('a', { nodeSizeLocked: true })

    expect(of('a')).toEqual(LOCKED)
    expect(of('b')).toBe(of('a'))
    expect(of('c')).toEqual(DEFAULT_STYLE_DEPENDENCIES)
    // The edited network is marked by the caller (postEdit), as for any edit
    expect(modified()).toEqual({ b: true })
  })

  it('write nothing for a value they already have', () => {
    store().bindNetworkStyle('a')
    store().bindNetworkStyle('b')
    const before = store().styles
    store().setStyleDependencies('a', { nodeSizeLocked: false })
    store().setStyleDependencies('a', {})
    expect(store().styles).toBe(before)
    expect(modified()).toEqual({})
  })

  it.each([
    ['an unknown name', { nodeSizeLocked: true, nope: true }],
    ['a string', { arrowColorMatchesEdge: true, nodeSizeLocked: 'true' }],
    ['a reserved key', JSON.parse('{"__proto__":true}')],
  ])('change nothing at all for %s', (_label, changes) => {
    store().bindNetworkStyle('a')
    const before = store().styles
    store().setStyleDependencies('a', changes as Partial<StyleDependencies>)
    expect(store().styles).toBe(before)
  })

  it('stay the same object while the visual properties change', () => {
    store().bindNetworkStyle('a')
    const before = of('a')
    store().setDefault('a', 'nodeWidth', 99)
    expect(of('a')).toBe(before)
  })

  // The event bus compares by reference: a new object for a bypassed property
  // would report a change of it
  it('leave the drawn style the same object, bypasses included', () => {
    store().bindNetworkStyle('a')
    store().setBypass('a', VisualPropertyName.NodeWidth, ['n1'], 80)
    const drawn = store().visualStyles.a

    store().setStyleDependencies('a', { arrowColorMatchesEdge: true })

    expect(of('a').arrowColorMatchesEdge).toBe(true)
    expect(store().visualStyles.a).toBe(drawn)
  })

  it('follow the style a network is switched to', () => {
    const id = store().createStyle('Locked', createVisualStyle(), LOCKED)
    store().bindNetworkStyle('a')
    store().assignStyle('a', id)
    expect(of('a')).toEqual(LOCKED)
    store().assignStyle('a', FALLBACK_STYLE_ID)
    expect(of('a')).toEqual(DEFAULT_STYLE_DEPENDENCIES)
  })

  it('are copied by Duplicate, and the copy is independent', () => {
    const id = store().createStyle('Locked', createVisualStyle(), LOCKED)
    const copy = store().duplicateStyle(id)!
    expect(store().styles[copy].dependencies).toEqual(LOCKED)
    store().bindNetworkStyle('a')
    store().assignStyle('a', copy)
    store().setStyleDependencies('a', { nodeSizeLocked: false })
    expect(store().styles[id].dependencies).toEqual(LOCKED)
  })

  it('make a preset edited, and Reset restores them', () => {
    store().bindNetworkStyle('a')
    store().bindNetworkStyle('b')
    store().setStyleDependencies('a', { arrowColorMatchesEdge: true })
    expect(isBuiltinEdited(store().styles[FALLBACK_STYLE_ID])).toBe(true)
    store().resetBuiltinStyle(FALLBACK_STYLE_ID)
    expect(of('b')).toEqual(DEFAULT_STYLE_DEPENDENCIES)
    expect(isBuiltinEdited(store().styles[FALLBACK_STYLE_ID])).toBe(false)
    expect(modified()).toEqual({ a: true, b: true })
  })

  it("go back to the original when another tab's preset row is deleted", () => {
    store().bindNetworkStyle('a')
    store().setStyleDependencies('a', { nodeSizeLocked: true })
    store().applyStoredStyle(FALLBACK_STYLE_ID, undefined)
    expect(of('a')).toEqual(DEFAULT_STYLE_DEPENDENCIES)
  })

  it('are those of Minimal until a style arrives from another tab', () => {
    store().applyStoredBinding('a', {
      networkId: 'a',
      styleId: 'later',
      bypasses: {},
    })
    expect(of('a')).toEqual(DEFAULT_STYLE_DEPENDENCIES)
    store().applyStoredStyle('later', {
      ...createBuiltinStyles()[0],
      id: 'later',
      name: 'Later',
      kind: 'workspace',
      dependencies: FLIPPED,
    })
    expect(of('a')).toEqual(FLIPPED)
  })

  describe('of styles arriving from CX2', () => {
    it.each(Object.keys(FLIPPED) as Array<keyof StyleDependencies>)(
      'keep styles that differ only in %s apart',
      (name) => {
        const other = { ...DEFAULT_STYLE_DEPENDENCIES, [name]: FLIPPED[name] }
        store().bindNetworkStyle('a', fromCx2())
        store().bindNetworkStyle('b', fromCx2(other))
        store().bindNetworkStyle('c', fromCx2(other))
        const { bindings } = store()
        expect(bindings.b.styleId).not.toBe(bindings.a.styleId)
        expect(bindings.c.styleId).toBe(bindings.b.styleId)
        expect(of('a')).toEqual(DEFAULT_STYLE_DEPENDENCIES)
        expect(of('c')).toEqual(other)
      },
    )

    it('keep a file equal to a preset, but locked, off the preset', () => {
      const minimal = store().styles[FALLBACK_STYLE_ID].visualStyle
      store().bindNetworkStyle('a', {
        visualStyle: minimal,
        dependencies: LOCKED,
        fromCx2: true,
      })
      expect(store().bindings.a.styleId).not.toBe(FALLBACK_STYLE_ID)
      expect(of('a')).toEqual(LOCKED)
    })

    it('come from the active entry of the set, and register the others', () => {
      const visualStyle = createVisualStyle()
      bindStylesOfCyNetwork(
        'a',
        {
          visualStyle,
          visualStyleSet: {
            activeStyleId: 'x',
            styles: {
              x: { id: 'x', name: 'X', visualStyle, dependencies: LOCKED },
              y: { id: 'y', name: 'Y', visualStyle, dependencies: FLIPPED },
            },
          },
        },
        { fromCx2: true },
      )
      expect(store().bindings.a.styleId).toBe('x')
      expect(of('a')).toEqual(LOCKED)
      expect(store().styles.y.dependencies).toEqual(FLIPPED)
    })

    it('still bind a file with bypasses but no style to an edited Minimal', () => {
      store().bindNetworkStyle('a')
      store().setStyleDependencies('a', { nodeSizeLocked: true })
      bindStylesOfCyNetwork(
        'b',
        {
          visualStyle: VisualStyleImpl.setBypass(
            createVisualStyle(),
            'nodeWidth',
            ['n1'],
            7,
          ),
          sourceHasStyle: false,
        },
        { fromCx2: true },
      )
      expect(store().bindings.b.styleId).toBe(FALLBACK_STYLE_ID)
    })

    it('are kept by a subnetwork whose root has no style', () => {
      bindToStyleOf('sub', 'not-loaded', createVisualStyle(), LOCKED)
      expect(of('sub')).toEqual(LOCKED)
    })
  })

  it('go out with the network, for export and App API results', () => {
    store().bindNetworkStyle('a', fromCx2(FLIPPED))
    const { styleId } = store().bindings.a
    expect(
      getVisualStyleSetSnapshot('a')?.styles[styleId].dependencies,
    ).toEqual(FLIPPED)

    const bound = withBoundStyle('a', { visualStyle: createVisualStyle() })
    const dependencies = bound.visualStyleSet?.styles[styleId].dependencies
    expect(dependencies).toEqual(FLIPPED)
    // Detached, like the visual style: the store's objects are frozen
    expect(Object.isFrozen(dependencies)).toBe(false)
  })
})
