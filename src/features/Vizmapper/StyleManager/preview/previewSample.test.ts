// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { ValueType, ValueTypeName } from '../../../../models/TableModel'
import {
  ContinuousMappingFunction,
  DiscreteMappingFunction,
  MappingFunctionType,
  VisualMappingFunction,
  VisualPropertyName,
  VisualStyle,
} from '../../../../models/VisualStyleModel'
import { createVisualStyle } from '../../../../models/VisualStyleModel/impl/visualStyleFnImpl'
import { VisualPropertyValueTypeName } from '../../../../models/VisualStyleModel/VisualPropertyValueTypeName'
import {
  buildStyleSample,
  MIN_HALF_DISTANCE,
  PreviewSample,
  previewPositions,
  STYLE_SAMPLE_EDGE_IDS,
  STYLE_SAMPLE_NODE_IDS,
  toPreviewStyle,
} from './previewSample'

/** A default style with every mapping removed, so each test adds its own. */
const unmappedStyle = (): VisualStyle => {
  const style = createVisualStyle()
  Object.values(style).forEach((vp) => {
    delete vp.mapping
  })
  return style
}

const withMapping = (
  style: VisualStyle,
  vpName: VisualPropertyName,
  mapping: VisualMappingFunction,
): VisualStyle => {
  style[vpName].mapping = mapping
  return style
}

const discrete = (
  attribute: string,
  entries: Array<[ValueType, any]>,
  attributeType?: ValueTypeName,
): DiscreteMappingFunction => ({
  type: MappingFunctionType.Discrete,
  attribute,
  attributeType,
  visualPropertyType: VisualPropertyValueTypeName.Color,
  defaultValue: '#000000',
  vpValueMap: new Map(entries),
})

const continuous = (
  attribute: string,
  min: ValueType,
  max: ValueType,
  attributeType?: ValueTypeName,
): ContinuousMappingFunction => ({
  type: MappingFunctionType.Continuous,
  attribute,
  attributeType,
  visualPropertyType: VisualPropertyValueTypeName.Number,
  defaultValue: 10,
  min: { value: min, vpValue: 10 },
  max: { value: max, vpValue: 100 },
  controlPoints: [],
  ltMinVpValue: 10,
  gtMaxVpValue: 100,
})

const passthrough = (
  attribute: string,
  attributeType?: ValueTypeName,
): VisualMappingFunction => ({
  type: MappingFunctionType.Passthrough,
  attribute,
  attributeType,
  visualPropertyType: VisualPropertyValueTypeName.String,
  defaultValue: '',
})

/** The cell of `column` for each node (n1, n2), `undefined` when absent. */
const nodeCells = (sample: PreviewSample, column: string) =>
  STYLE_SAMPLE_NODE_IDS.map((id) => sample.nodeTable.rows.get(id)?.[column])

/** The cell of `column` for each edge (e1, e2, e3), `undefined` when absent. */
const edgeCells = (sample: PreviewSample, column: string) =>
  STYLE_SAMPLE_EDGE_IDS.map((id) => sample.edgeTable.rows.get(id)?.[column])

const columnNames = (sample: PreviewSample, group: 'node' | 'edge') =>
  (group === 'node' ? sample.nodeTable : sample.edgeTable).columns.map(
    (c) => c.name,
  )

const columnType = (
  sample: PreviewSample,
  group: 'node' | 'edge',
  name: string,
) =>
  (group === 'node' ? sample.nodeTable : sample.edgeTable).columns.find(
    (c) => c.name === name,
  )?.type

describe('buildStyleSample', () => {
  it('builds two nodes and three parallel edges from node 1 to node 2', () => {
    const sample = buildStyleSample(unmappedStyle())

    expect(sample.network.nodes.map((n) => n.id)).toEqual(['n1', 'n2'])
    expect(sample.network.edges).toEqual([
      { id: 'e1', s: 'n1', t: 'n2' },
      { id: 'e2', s: 'n1', t: 'n2' },
      { id: 'e3', s: 'n1', t: 'n2' },
    ])
  })

  it('places node 1 left of node 2 on the same row', () => {
    const { positions } = buildStyleSample(unmappedStyle())

    expect(positions.n1.x).toBeLessThan(positions.n2.x)
    expect(positions.n1.y).toBe(positions.n2.y)
  })

  it('has no columns when the style maps nothing', () => {
    const sample = buildStyleSample(unmappedStyle())

    expect(columnNames(sample, 'node')).toEqual([])
    expect(columnNames(sample, 'edge')).toEqual([])
  })

  it('keys every sample the same: it depends on the style alone', () => {
    expect(buildStyleSample(unmappedStyle()).key).toBe(
      buildStyleSample(createVisualStyle()).key,
    )
  })

  describe('discrete mappings', () => {
    const keys = ['a', 'b', 'c', 'd', 'e']
    const sampleWithKeys = (n: number) => {
      const entries = keys
        .slice(0, n)
        .map((k): [ValueType, any] => [k, '#ffffff'])
      const style = unmappedStyle()
      withMapping(style, 'nodeBackgroundColor', discrete('type', entries))
      withMapping(style, 'edgeLineColor', discrete('kind', entries))
      return buildStyleSample(style)
    }

    it.each([
      [0, [undefined, undefined], [undefined, undefined, undefined]],
      [1, ['a', undefined], ['a', undefined, undefined]],
      [2, ['a', 'b'], ['a', 'b', undefined]],
      [3, ['a', 'c'], ['a', 'b', 'c']],
      [4, ['a', 'd'], ['a', 'b', 'd']],
      [5, ['a', 'e'], ['a', 'c', 'e']],
    ])('with %i keys, nodes get %j and edges get %j', (n, nodes, edges) => {
      const sample = sampleWithKeys(n)

      expect(nodeCells(sample, 'type')).toEqual(nodes)
      expect(edgeCells(sample, 'kind')).toEqual(edges)
    })

    it('keeps the column even when the mapping has no keys', () => {
      const sample = sampleWithKeys(0)

      expect(columnNames(sample, 'node')).toEqual(['type'])
    })

    it('uses the mapping attribute type for the column', () => {
      const style = withMapping(
        unmappedStyle(),
        'nodeBackgroundColor',
        discrete(
          'rank',
          [
            [1, '#ff0000'],
            [2, '#00ff00'],
          ],
          ValueTypeName.Integer,
        ),
      )
      const sample = buildStyleSample(style)

      expect(columnType(sample, 'node', 'rank')).toBe(ValueTypeName.Integer)
      expect(nodeCells(sample, 'rank')).toEqual([1, 2])
    })

    it.each([
      ['x', ValueTypeName.String],
      [true, ValueTypeName.Boolean],
      [1.5, ValueTypeName.Double],
    ])(
      'infers the column type from a %j key when none is recorded',
      (key, type) => {
        const style = withMapping(
          unmappedStyle(),
          'nodeBackgroundColor',
          discrete('col', [[key, '#ff0000']]),
        )

        expect(columnType(buildStyleSample(style), 'node', 'col')).toBe(type)
      },
    )

    it('wraps a key in a list for a list column', () => {
      const style = withMapping(
        unmappedStyle(),
        'nodeBackgroundColor',
        discrete(
          'tags',
          [
            ['a', '#ff0000'],
            ['b', '#00ff00'],
          ],
          ValueTypeName.ListString,
        ),
      )

      expect(nodeCells(buildStyleSample(style), 'tags')).toEqual([['a'], ['b']])
    })
  })

  describe('continuous mappings', () => {
    it('gives nodes min and max, edges min, midpoint and max', () => {
      const style = unmappedStyle()
      withMapping(style, 'nodeWidth', continuous('score', 0, 1))
      withMapping(style, 'edgeWidth', continuous('weight', 2, 7))
      const sample = buildStyleSample(style)

      expect(nodeCells(sample, 'score')).toEqual([0, 1])
      expect(edgeCells(sample, 'weight')).toEqual([2, 4.5, 7])
      expect(columnType(sample, 'edge', 'weight')).toBe(ValueTypeName.Double)
    })

    it.each([ValueTypeName.Integer, ValueTypeName.Long])(
      'rounds the midpoint for a %s column',
      (type) => {
        const style = withMapping(
          unmappedStyle(),
          'edgeWidth',
          continuous('weight', 2, 7, type),
        )

        expect(edgeCells(buildStyleSample(style), 'weight')).toEqual([2, 5, 7])
      },
    )

    it('skips a mapping whose bounds are not numbers', () => {
      const style = withMapping(
        unmappedStyle(),
        'nodeWidth',
        continuous('score', 'low', 'high'),
      )

      expect(columnNames(buildStyleSample(style), 'node')).toEqual([])
    })
  })

  it('stores a column named __proto__ as an own cell', () => {
    const style = unmappedStyle()
    withMapping(
      style,
      'nodeBackgroundColor',
      discrete('__proto__', [
        ['a', '#ff0000'],
        ['b', '#00ff00'],
      ]),
    )
    const sample = buildStyleSample(style)

    STYLE_SAMPLE_NODE_IDS.forEach((id, i) => {
      const row = sample.nodeTable.rows.get(id) ?? {}
      expect(Object.hasOwn(row, '__proto__')).toBe(true)
      expect(row.__proto__).toBe(['a', 'b'][i])
      // The row keeps the ordinary prototype.
      expect(Object.getPrototypeOf(row)).toBe(Object.prototype)
    })
  })

  describe('shared columns', () => {
    it('lets the first mapping in visual-property order fill the column', () => {
      const style = unmappedStyle()
      // nodeShape precedes nodeBackgroundColor in the default style
      const order = Object.keys(style)
      expect(order.indexOf('nodeShape')).toBeLessThan(
        order.indexOf('nodeBackgroundColor'),
      )
      withMapping(
        style,
        'nodeShape',
        discrete('type', [
          ['x', 'ellipse'],
          ['y', 'rectangle'],
        ]),
      )
      withMapping(
        style,
        'nodeBackgroundColor',
        discrete('type', [
          ['a', '#ff0000'],
          ['c', '#0000ff'],
        ]),
      )
      const sample = buildStyleSample(style)

      expect(nodeCells(sample, 'type')).toEqual(['x', 'y'])
      expect(columnNames(sample, 'node')).toEqual(['type'])
    })

    it('keeps node and edge columns of the same name apart', () => {
      const style = unmappedStyle()
      withMapping(style, 'nodeWidth', continuous('w', 0, 10))
      withMapping(style, 'edgeWidth', continuous('w', 100, 200))
      const sample = buildStyleSample(style)

      expect(nodeCells(sample, 'w')).toEqual([0, 10])
      expect(edgeCells(sample, 'w')).toEqual([100, 150, 200])
    })
  })

  it('adds no column for a passthrough mapping, Node Label included', () => {
    const style = unmappedStyle()
    withMapping(style, 'nodeLabel', passthrough('name'))
    withMapping(style, 'nodeBackgroundColor', passthrough('color'))
    withMapping(style, 'edgeLabel', passthrough('interaction'))
    const sample = buildStyleSample(style)

    expect(columnNames(sample, 'node')).toEqual([])
    expect(columnNames(sample, 'edge')).toEqual([])
  })

  it('ignores network mappings', () => {
    const style = unmappedStyle()
    withMapping(
      style,
      'networkBackgroundColor',
      discrete('x', [['a', '#ffffff']]),
    )

    const sample = buildStyleSample(style)

    expect(columnNames(sample, 'node')).toEqual([])
    expect(columnNames(sample, 'edge')).toEqual([])
  })
})

describe('toPreviewStyle', () => {
  const labels = (style: VisualStyle) =>
    STYLE_SAMPLE_NODE_IDS.map((id) => style.nodeLabel.bypassMap.get(id))

  it('removes every passthrough mapping, Node Label included', () => {
    const style = unmappedStyle()
    withMapping(style, 'nodeLabel', passthrough('name'))
    withMapping(style, 'edgeLabel', passthrough('interaction'))
    withMapping(style, 'nodeBackgroundColor', passthrough('color'))
    withMapping(style, 'nodeWidth', continuous('score', 0, 1))

    const preview = toPreviewStyle(style)

    expect(preview.nodeLabel.mapping).toBeUndefined()
    expect(preview.edgeLabel.mapping).toBeUndefined()
    expect(preview.nodeBackgroundColor.mapping).toBeUndefined()
    expect(preview.nodeWidth.mapping?.type).toBe(MappingFunctionType.Continuous)
  })

  it('removes the bypasses, which name another network’s elements', () => {
    const style = unmappedStyle()
    style.nodeBackgroundColor.bypassMap.set('42', '#ff0000')
    style.edgeWidth.bypassMap.set('7', 9)

    const preview = toPreviewStyle(style)

    expect(preview.nodeBackgroundColor.bypassMap.size).toBe(0)
    expect(preview.edgeWidth.bypassMap.size).toBe(0)
  })

  it.each([
    [undefined, ['Source', 'Target']],
    [ValueTypeName.String, ['Source', 'Target']],
    [ValueTypeName.Integer, ['1', '2']],
    [ValueTypeName.Long, ['1', '2']],
    [ValueTypeName.Double, ['0.1', '0.2']],
    [ValueTypeName.Boolean, ['true', 'false']],
  ])(
    'labels the nodes by bypass for a %s Node Label passthrough: %j',
    (attributeType, values) => {
      const style = withMapping(
        unmappedStyle(),
        'nodeLabel',
        passthrough('name', attributeType),
      )

      expect(labels(toPreviewStyle(style))).toEqual(values)
    },
  )

  it('labels the nodes whatever another mapping puts in the column', () => {
    const style = unmappedStyle()
    withMapping(style, 'nodeLabel', passthrough('type'))
    withMapping(
      style,
      'nodeBackgroundColor',
      discrete('type', [
        ['a very long key that would zoom the thumbnail out', '#ff0000'],
        ['b', '#00ff00'],
      ]),
    )

    expect(labels(toPreviewStyle(style))).toEqual(['Source', 'Target'])
  })

  it('sets no label for a list column', () => {
    const style = withMapping(
      unmappedStyle(),
      'nodeLabel',
      passthrough('aliases', ValueTypeName.ListString),
    )

    expect(toPreviewStyle(style).nodeLabel.bypassMap.size).toBe(0)
  })

  it('sets no label when Node Label is not a passthrough', () => {
    const style = withMapping(
      unmappedStyle(),
      'nodeLabel',
      discrete('type', [['a', 'A']]),
    )

    const preview = toPreviewStyle(style)

    expect(preview.nodeLabel.bypassMap.size).toBe(0)
    expect(preview.nodeLabel.mapping?.type).toBe(MappingFunctionType.Discrete)
  })

  it('never labels edges', () => {
    const style = withMapping(
      unmappedStyle(),
      'edgeLabel',
      passthrough('interaction'),
    )

    expect(toPreviewStyle(style).edgeLabel.bypassMap.size).toBe(0)
  })

  it.each([
    ['a default', undefined],
    ['a discrete mapping', discrete('kind', [['a', 'a long edge label']])],
    ['a continuous mapping', continuous('weight', 0, 1)],
  ])('draws no edge label set by %s', (_case, mapping) => {
    const style = unmappedStyle()
    style.edgeLabel.defaultValue = 'interacts with'
    if (mapping !== undefined) withMapping(style, 'edgeLabel', mapping)

    const preview = toPreviewStyle(style)

    expect(preview.edgeLabel.defaultValue).toBe('')
    expect(preview.edgeLabel.mapping).toBeUndefined()
    expect(preview.edgeLabel.bypassMap.size).toBe(0)
  })

  it('labels the default style with Source and Target', () => {
    expect(labels(toPreviewStyle(createVisualStyle()))).toEqual([
      'Source',
      'Target',
    ])
  })

  it('does not change the style it was given', () => {
    const style = unmappedStyle()
    withMapping(style, 'nodeLabel', passthrough('name'))
    style.nodeBackgroundColor.bypassMap.set('42', '#ff0000')

    toPreviewStyle(style)

    expect(style.nodeLabel.mapping).toBeDefined()
    expect(style.nodeLabel.bypassMap.size).toBe(0)
    expect(style.nodeBackgroundColor.bypassMap.size).toBe(1)
  })
})

describe('previewPositions', () => {
  it('keeps the minimum distance for small nodes', () => {
    expect(previewPositions(10, 10)).toEqual({
      n1: { x: -MIN_HALF_DISTANCE, y: 0 },
      n2: { x: MIN_HALF_DISTANCE, y: 0 },
    })
  })

  it('moves large nodes apart so their edges stay visible', () => {
    const { n1, n2 } = previewPositions(300, 500)
    const gap = n2.x - n1.x - 300 / 2 - 500 / 2

    expect(gap).toBeGreaterThan(0)
    expect(n1.y).toBe(n2.y)
  })

  it('treats a non-numeric width as the minimum', () => {
    expect(previewPositions(Number.NaN, Number.NaN)).toEqual(
      previewPositions(0, 0),
    )
  })
})
