// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { MappingFunctionType } from '../VisualMappingFunction/MappingFunctionType'
import { DEFAULT_STYLE_NAME, VisualStyleSet } from '../VisualStyleSet'
import { createVisualStyle } from './visualStyleFnImpl'
import {
  cloneVisualStyle,
  createStyleId,
  createStyleSet,
  getActiveStyle,
  isValidStyleSet,
  isValidVisualStyle,
  stripBypasses,
  uniqueStyleName,
  visualStyleProblem,
} from './visualStyleSetImpl'

describe('cloneVisualStyle', () => {
  it('should produce a deep copy sharing no references', () => {
    const original = createVisualStyle()
    original.nodeShape.defaultValue = 'diamond'
    original.nodeBackgroundColor.bypassMap.set('node-1', '#FF0000')

    const clone = cloneVisualStyle(original)

    expect(clone).not.toBe(original)
    expect(clone.nodeShape.defaultValue).toBe('diamond')
    expect(clone.nodeBackgroundColor.bypassMap.get('node-1')).toBe('#FF0000')

    // Mutating the clone must not leak into the original
    clone.nodeShape.defaultValue = 'ellipse'
    clone.nodeBackgroundColor.bypassMap.set('node-2', '#00FF00')
    expect(original.nodeShape.defaultValue).toBe('diamond')
    expect(original.nodeBackgroundColor.bypassMap.has('node-2')).toBe(false)
  })

  it('should clone discrete mapping vpValueMap as an independent Map', () => {
    const original = createVisualStyle()
    original.nodeShape.mapping = {
      type: 'discrete',
      attribute: 'type',
      vpValueMap: new Map([['a', 'ellipse']]),
      visualPropertyType: original.nodeShape.type,
      defaultValue: original.nodeShape.defaultValue,
    } as any

    const clone = cloneVisualStyle(original)
    const clonedMapping = clone.nodeShape.mapping as any
    expect(clonedMapping.vpValueMap).toBeInstanceOf(Map)
    expect(clonedMapping.vpValueMap.get('a')).toBe('ellipse')

    clonedMapping.vpValueMap.set('b', 'diamond')
    expect((original.nodeShape.mapping as any).vpValueMap.has('b')).toBe(false)
  })
})

describe('stripBypasses', () => {
  it('should remove all bypasses without touching the source', () => {
    const original = createVisualStyle()
    original.nodeBackgroundColor.bypassMap.set('node-1', '#FF0000')
    original.edgeLineColor.bypassMap.set('edge-1', '#0000FF')

    const stripped = stripBypasses(original)

    expect(stripped.nodeBackgroundColor.bypassMap.size).toBe(0)
    expect(stripped.edgeLineColor.bypassMap.size).toBe(0)
    expect(original.nodeBackgroundColor.bypassMap.size).toBe(1)
  })
})

describe('createStyleSet', () => {
  it('should wrap a style as a single-entry set with the default name', () => {
    const visualStyle = createVisualStyle()
    const styleSet = createStyleSet(visualStyle)

    const entries = Object.values(styleSet.styles)
    expect(entries).toHaveLength(1)
    expect(entries[0].name).toBe(DEFAULT_STYLE_NAME)
    expect(entries[0].id).toBe(styleSet.activeStyleId)
    expect(entries[0].visualStyle).toBe(visualStyle)
    expect(isValidStyleSet(styleSet)).toBe(true)
  })

  it('should generate unique ids', () => {
    const a = createStyleSet(createVisualStyle())
    const b = createStyleSet(createVisualStyle())
    expect(a.activeStyleId).not.toBe(b.activeStyleId)
  })
})

describe('getActiveStyle', () => {
  it('should resolve the active entry', () => {
    const styleSet = createStyleSet(createVisualStyle(), 'My Style')
    expect(getActiveStyle(styleSet)?.name).toBe('My Style')
  })

  it('should return undefined for a dangling active pointer', () => {
    const styleSet = createStyleSet(createVisualStyle())
    const broken: VisualStyleSet = { ...styleSet, activeStyleId: 'missing' }
    expect(getActiveStyle(broken)).toBeUndefined()
  })
})

describe('isValidStyleSet', () => {
  // Review on #1063: an active id like `toString` must not resolve
  // through the prototype
  it('rejects an active id that only an inherited property answers', () => {
    const style = createVisualStyle()
    expect(
      isValidStyleSet({
        activeStyleId: 'toString',
        styles: { a: { id: 'a', name: 'A', visualStyle: style } },
      }),
    ).toBe(false)
  })

  it('should reject an empty set', () => {
    expect(
      isValidStyleSet({ activeStyleId: 'x', styles: {} } as VisualStyleSet),
    ).toBe(false)
  })

  it('should reject a dangling active pointer', () => {
    const styleSet = createStyleSet(createVisualStyle())
    expect(isValidStyleSet({ ...styleSet, activeStyleId: 'nope' })).toBe(false)
  })

  it('should reject entries whose key does not match their id', () => {
    const visualStyle = createVisualStyle()
    const id = createStyleId()
    expect(
      isValidStyleSet({
        activeStyleId: id,
        styles: { [id]: { id: 'other', name: 'x', visualStyle } },
      }),
    ).toBe(false)
  })

  it('should reject entries without content', () => {
    const id = createStyleId()
    expect(
      isValidStyleSet({
        activeStyleId: id,
        styles: { [id]: { id, name: 'x', visualStyle: undefined as any } },
      }),
    ).toBe(false)
  })
})

describe('uniqueStyleName', () => {
  it('should return the base name when unique', () => {
    expect(uniqueStyleName('Publication', ['Default'])).toBe('Publication')
  })

  it('should append a counter on collision', () => {
    expect(uniqueStyleName('Style', ['Style'])).toBe('Style 2')
    expect(uniqueStyleName('Style', ['Style', 'Style 2'])).toBe('Style 3')
  })

  it('should fall back to the default name for blank input', () => {
    expect(uniqueStyleName('   ', [])).toBe(DEFAULT_STYLE_NAME)
    expect(uniqueStyleName('', [DEFAULT_STYLE_NAME])).toBe(
      `${DEFAULT_STYLE_NAME} 2`,
    )
  })

  it('should trim whitespace', () => {
    expect(uniqueStyleName('  My Style  ', [])).toBe('My Style')
  })
})

describe('isValidVisualStyle', () => {
  /** A complete style with one property replaced by `vp`. */
  const styleWith = (vpName: string, vp: unknown): any => {
    const style: any = createVisualStyle()
    style[vpName] = vp
    return style
  }

  it('should accept a style built by the host', () => {
    expect(isValidVisualStyle(createVisualStyle())).toBe(true)
  })

  it('should accept a style carrying a mapping', () => {
    const style = createVisualStyle()
    style.nodeLabel.mapping = {
      type: MappingFunctionType.Passthrough,
      attribute: 'name',
      visualPropertyType: 'string',
      defaultValue: '',
    }
    expect(isValidVisualStyle(style)).toBe(true)
  })

  it('should accept a style carrying unknown extra fields', () => {
    // A stored style can carry fields the VisualStyle type does not describe;
    // visualStyleApi.getVisualProperties skips them the same way.
    const style: any = createVisualStyle()
    style.someInternalField = { whatever: true }
    expect(isValidVisualStyle(style)).toBe(true)
  })

  it('should reject non-objects', () => {
    expect(isValidVisualStyle(undefined)).toBe(false)
    expect(isValidVisualStyle(null)).toBe(false)
    expect(isValidVisualStyle('nodeShape')).toBe(false)
    expect(isValidVisualStyle(42)).toBe(false)
    expect(isValidVisualStyle([])).toBe(false)
  })

  it('should reject an object holding no visual property at all', () => {
    expect(isValidVisualStyle({})).toBe(false)
    expect(isValidVisualStyle({ someInternalField: 1 })).toBe(false)
  })

  it('should reject a PARTIAL style, however well-formed', () => {
    // VisualStyle is a total record over VisualPropertyName. Applying a
    // partial one would silently drop every property it omits from the
    // network's style, with no way back except switching styles.
    const complete: any = createVisualStyle()
    const onlyNodeShape = { nodeShape: complete.nodeShape }

    expect(isValidVisualStyle(onlyNodeShape)).toBe(false)
    expect(visualStyleProblem(onlyNodeShape)).toContain('missing')

    delete complete.edgeWidth
    expect(isValidVisualStyle(complete)).toBe(false)
    expect(visualStyleProblem(complete)).toContain('edgeWidth')
  })

  it('should reject a property that is not an object', () => {
    expect(isValidVisualStyle(styleWith('nodeShape', 'diamond'))).toBe(false)
  })

  it('should reject a property with a missing or unknown group', () => {
    expect(
      isValidVisualStyle(
        styleWith('nodeShape', { type: 'nodeShape', defaultValue: 'ellipse' }),
      ),
    ).toBe(false)
    expect(
      isValidVisualStyle(
        styleWith('nodeShape', {
          group: 'hyperedge',
          type: 'nodeShape',
          defaultValue: 'ellipse',
        }),
      ),
    ).toBe(false)
  })

  it('should reject a property with no type or no defaultValue', () => {
    expect(
      isValidVisualStyle(
        styleWith('nodeShape', { group: 'node', defaultValue: 'ellipse' }),
      ),
    ).toBe(false)
    expect(
      isValidVisualStyle(
        styleWith('nodeShape', { group: 'node', type: 'nodeShape' }),
      ),
    ).toBe(false)
  })

  it('should reject a malformed mapping', () => {
    const base = { group: 'node', type: 'string', defaultValue: '' }
    expect(
      isValidVisualStyle(
        styleWith('nodeLabel', { ...base, mapping: 'passthrough' }),
      ),
    ).toBe(false)
    expect(
      isValidVisualStyle(
        styleWith('nodeLabel', {
          ...base,
          mapping: { type: 'quadratic', attribute: 'x' },
        }),
      ),
    ).toBe(false)
    expect(
      isValidVisualStyle(
        styleWith('nodeLabel', {
          ...base,
          mapping: { type: MappingFunctionType.Discrete },
        }),
      ),
    ).toBe(false)
  })

  it('should ignore bypassMap, which every consumer strips', () => {
    const style: any = createVisualStyle()
    style.nodeShape.bypassMap = { 'not-a': 'map' }
    expect(isValidVisualStyle(style)).toBe(true)
  })
})

describe('visualStyleProblem', () => {
  it('should return undefined for a valid style', () => {
    expect(visualStyleProblem(createVisualStyle())).toBeUndefined()
  })

  // Review on #1062: a mapping missing what its type needs used to pass and
  // throw later, in the mapper or the CX2 export.
  describe('mapping structure', () => {
    const withMapping = (mapping: unknown) => {
      const style: any = createVisualStyle()
      style.nodeBackgroundColor = { ...style.nodeBackgroundColor, mapping }
      return style
    }
    const point = (value: unknown) => ({ value, vpValue: '#000000' })

    it.each([
      ['discrete without a vpValueMap', { type: 'discrete', attribute: 'a' }],
      [
        'discrete with a plain object for vpValueMap',
        { type: 'discrete', attribute: 'a', vpValueMap: {} },
      ],
      ['continuous without points', { type: 'continuous', attribute: 'a' }],
      [
        'continuous without controlPoints',
        { type: 'continuous', attribute: 'a', min: point(0), max: point(1) },
      ],
      [
        'continuous with a point lacking a vpValue',
        {
          type: 'continuous',
          attribute: 'a',
          min: point(0),
          max: point(1),
          controlPoints: [{ value: 0.5 }],
        },
      ],
    ])('rejects %s', (_label, mapping) => {
      expect(visualStyleProblem(withMapping(mapping))).toMatch(
        /^nodeBackgroundColor has a (discrete|continuous) mapping with no/,
      )
    })

    it.each([
      ['passthrough', { type: 'passthrough', attribute: 'name' }],
      [
        'discrete with a Map',
        { type: 'discrete', attribute: 'a', vpValueMap: new Map() },
      ],
      [
        // What the CX2 importer makes when a file omits the inner value.
        'continuous whose min and max lack a vpValue',
        {
          type: 'continuous',
          attribute: 'a',
          min: { value: 0 },
          max: { value: 1 },
          controlPoints: [],
        },
      ],
      [
        'continuous with every point',
        {
          type: 'continuous',
          attribute: 'a',
          min: point(0),
          max: point(1),
          controlPoints: [point(0), point(1)],
        },
      ],
    ])('accepts %s', (_label, mapping) => {
      expect(visualStyleProblem(withMapping(mapping))).toBeUndefined()
    })
  })

  it.each(['name', 'displayName'])(
    'should reject a property with no %s',
    (field) => {
      const style: any = createVisualStyle()
      for (const value of [undefined, 42]) {
        style.edgeWidth = { ...style.edgeWidth, [field]: value }
        expect(visualStyleProblem(style)).toBe(`edgeWidth has no ${field}`)
      }
    },
  )

  it('should name the offending property', () => {
    const style: any = createVisualStyle()
    delete style.edgeWidth.defaultValue
    expect(visualStyleProblem(style)).toBe('edgeWidth has no defaultValue')
  })

  it('should report how many properties are missing, and name a few', () => {
    const problem = visualStyleProblem({
      nodeShape: createVisualStyle().nodeShape,
    })
    expect(problem).toMatch(/missing 65 of 66 visual properties \(/)
    // Truncated rather than listing all 65
    expect(problem).toContain('…')
  })
})
