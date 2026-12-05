// @vitest-environment node
// Custom graphics slots vs. their paired Size/Position visual properties.
import { describe, expect, it } from 'vitest'

import NetworkFn from '../../NetworkModel'
import { ValueType } from '../../TableModel'
import { createTable } from '../../TableModel/impl/inMemoryTable'
import { MappingFunctionType } from '../VisualMappingFunction/MappingFunctionType'
import { VisualPropertyName } from '../VisualPropertyName'
import {
  CustomGraphicsNameType,
  CustomGraphicsType,
} from '../VisualPropertyValue/CustomGraphicsType'
import { VisualPropertyValueTypeName } from '../VisualPropertyValueTypeName'
import { createNewNetworkView } from './computeViewUtil'
import {
  getCustomGraphicNodeVps,
  getFirstValidCustomGraphicVp,
  getNonCustomGraphicVps,
} from './customGraphicsImpl'
import { cxVisualPropertyConverter } from './cxVisualPropertyConverter'
import { SpecialPropertyName } from './CyjsProperties/CyjsStyleModels/directMappingSelector'
import { DEFAULT_CUSTOM_GRAPHICS_SIZE } from './defaultVisualStyle'
import { createVisualStyle, nodeVisualProperties } from './visualStyleFnImpl'

describe('getCustomGraphicNodeVps', () => {
  it('returns only the nine graphic slots, in slot order', () => {
    const names = getCustomGraphicNodeVps(
      nodeVisualProperties(createVisualStyle()),
    ).map((vp) => vp.name)
    expect(names).toEqual([
      'nodeImageChart1',
      'nodeImageChart2',
      'nodeImageChart3',
      'nodeImageChart4',
      'nodeImageChart5',
      'nodeImageChart6',
      'nodeImageChart7',
      'nodeImageChart8',
      'nodeImageChart9',
    ])
  })

  it('leaves Size and Position out of the non-graphic properties too', () => {
    const names = getNonCustomGraphicVps(
      nodeVisualProperties(createVisualStyle()),
    ).map((vp) => vp.name)
    expect(names.some((n) => n.startsWith('nodeImageChart'))).toBe(false)
  })
})

describe('getFirstValidCustomGraphicVp', () => {
  it('never picks a Size or Position property with a passthrough mapping', () => {
    const vs = createVisualStyle()
    const image: CustomGraphicsType = {
      type: 'image',
      name: CustomGraphicsNameType.Image,
      properties: { url: 'https://example.com/a.png' },
    }
    // Slot 1 holds an unsupported chart, so no slot is "fully valid".
    vs.nodeImageChart1.defaultValue = {
      type: 'chart',
      name: CustomGraphicsNameType.LineChart,
      properties: {},
    }
    vs.nodeImageChart2.bypassMap.set('n1', image)
    vs.nodeImageChart2.defaultValue = vs.nodeImageChart1.defaultValue
    vs.nodeImageChartSize1.mapping = {
      type: MappingFunctionType.Passthrough,
      attribute: 'size',
      visualPropertyType: VisualPropertyValueTypeName.Number,
      defaultValue: 50,
    }
    const picked = getFirstValidCustomGraphicVp(nodeVisualProperties(vs))
    expect(picked?.name).not.toBe('nodeImageChartSize1')
  })
})

describe('cxVisualPropertyConverter custom graphics size', () => {
  it('binds the custom graphics size converter to every SIZE slot', () => {
    for (let i = 1; i <= 9; i++) {
      const converter =
        cxVisualPropertyConverter[
          `nodeImageChartSize${i}` as VisualPropertyName
        ]
      expect(converter.cxVPName).toBe(`NODE_CUSTOMGRAPHICS_SIZE_${i}`)
      expect(converter.valueConverter('62.0' as any)).toBe(62)
      expect(converter.valueConverter(undefined as any)).toBe(
        DEFAULT_CUSTOM_GRAPHICS_SIZE,
      )
    }
  })
})

describe('custom graphics passthrough with a missing cell', () => {
  it('renders the slot default value', () => {
    const network = NetworkFn.createNetworkFromLists(
      'net',
      [{ id: 'n1' }, { id: 'n2' }],
      [],
    )
    const nodeTable = createTable(
      'nodes',
      [{ name: 'img', type: 'string' }],
      new Map<string, Record<string, ValueType>>([
        ['n1', { img: 'https://example.com/n1.png' }],
        ['n2', {}],
      ]),
    )
    const vs = createVisualStyle()
    const fallback: CustomGraphicsType = {
      type: 'image',
      name: CustomGraphicsNameType.Image,
      properties: { url: 'https://example.com/default.png' },
    }
    vs.nodeImageChart1.defaultValue = fallback
    vs.nodeImageChart1.mapping = {
      type: MappingFunctionType.Passthrough,
      attribute: 'img',
      visualPropertyType: VisualPropertyValueTypeName.CustomGraphic,
      defaultValue: fallback,
    }

    const view = createNewNetworkView(
      network,
      vs,
      nodeTable,
      createTable('edges'),
    )
    const image = (id: string) =>
      view.nodeViews[id].values.get(
        SpecialPropertyName.BackgroundImage as VisualPropertyName,
      )
    expect(image('n1')).toEqual(['https://example.com/n1.png'])
    expect(image('n2')).toEqual(['https://example.com/default.png'])
  })
})

describe('nine custom graphics slots in the view', () => {
  const bar: CustomGraphicsType = {
    type: 'chart',
    name: CustomGraphicsNameType.BarChart,
    properties: { cy_values: [1, 2], cy_colors: ['#0000ff'] },
  }
  const image: CustomGraphicsType = {
    type: 'image',
    name: CustomGraphicsNameType.Image,
    properties: { url: 'https://example.com/a.png' },
  }
  const networkOf = (count: number) =>
    NetworkFn.createNetworkFromLists(
      'net',
      Array.from({ length: count }, (_v, at) => ({ id: `n${at}` })),
      [],
    )
  const valueOf = (view: any, key: string) =>
    view.nodeViews.n0.values.get(key as VisualPropertyName)

  it('draws every slot, with Size and Position, as one layer each', () => {
    const vs = createVisualStyle()
    vs.nodeImageChart2.defaultValue = image
    vs.nodeImageChart7.defaultValue = bar
    vs.nodeImageChartSize7.defaultValue = 20
    vs.nodeImageChartPosition7.defaultValue = {
      JUSTIFICATION: 'center',
      MARGIN_X: 0,
      MARGIN_Y: 0,
      ENTITY_ANCHOR: 'E',
      GRAPHICS_ANCHOR: 'W',
    }
    const view = createNewNetworkView(
      networkOf(1),
      vs,
      createTable('nodes'),
      createTable('edges'),
      { visualEditorProperties: { nodeCustomGraphicsSizeSync: false } },
    )
    const images = valueOf(view, SpecialPropertyName.BackgroundImage)
    expect(images).toHaveLength(2)
    expect(images[0]).toBe('https://example.com/a.png')
    expect(valueOf(view, SpecialPropertyName.BackgroundWidth)).toEqual([
      '50px',
      '20px',
    ])
    expect(valueOf(view, SpecialPropertyName.BoundsExpansion)).toBeDefined()
  })

  it('hides chart layers above MAX_CHART_NODES and reports it once', () => {
    const vs = createVisualStyle()
    vs.nodeImageChart1.defaultValue = bar
    vs.nodeImageChart2.defaultValue = image
    const reports: number[] = []
    const view = createNewNetworkView(
      networkOf(1001),
      vs,
      createTable('nodes'),
      createTable('edges'),
      { onChartsHidden: (count) => reports.push(count) },
    )
    expect(reports).toEqual([1001])
    expect(valueOf(view, SpecialPropertyName.BackgroundImage)).toEqual([
      'https://example.com/a.png',
    ])
  })

  it('draws charts at MAX_CHART_NODES without a report', () => {
    const vs = createVisualStyle()
    vs.nodeImageChart1.defaultValue = bar
    const reports: number[] = []
    const view = createNewNetworkView(
      networkOf(1000),
      vs,
      createTable('nodes'),
      createTable('edges'),
      { onChartsHidden: (count) => reports.push(count) },
    )
    expect(reports).toEqual([])
    expect(valueOf(view, SpecialPropertyName.BackgroundImage)).toHaveLength(1)
  })

  it('counts only nodes that carry a chart against MAX_CHART_NODES', () => {
    const vs = createVisualStyle()
    vs.nodeImageChart2.defaultValue = image
    for (const id of ['n0', 'n1', 'n2']) {
      vs.nodeImageChart1.bypassMap.set(id, bar)
    }
    const reports: number[] = []
    const view = createNewNetworkView(
      networkOf(5000),
      vs,
      createTable('nodes'),
      createTable('edges'),
      { onChartsHidden: (count) => reports.push(count) },
    )
    expect(reports).toEqual([])
    const images = valueOf(view, SpecialPropertyName.BackgroundImage)
    expect(images).toHaveLength(2)
    expect(images[1]).toBe('https://example.com/a.png')
    expect(
      view.nodeViews.n4999.values.get(
        SpecialPropertyName.BackgroundImage as VisualPropertyName,
      ),
    ).toEqual(['https://example.com/a.png'])
  })

  it('reports the number of nodes that carry a chart', () => {
    const vs = createVisualStyle()
    for (let at = 0; at < 1001; at++) {
      vs.nodeImageChart1.bypassMap.set(`n${at}`, bar)
    }
    const reports: number[] = []
    createNewNetworkView(
      networkOf(3000),
      vs,
      createTable('nodes'),
      createTable('edges'),
      { onChartsHidden: (count) => reports.push(count) },
    )
    expect(reports).toEqual([1001])
  })
})
