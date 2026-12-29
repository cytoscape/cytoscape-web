// @vitest-environment node
// Custom graphics Size/Position round-trip through CX2 export and import.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { CyNetwork } from '../../CyNetworkModel'
import NetworkFn, { Network } from '../../NetworkModel'
import { createTable } from '../../TableModel/impl/inMemoryTable'
import { createViewModel } from '../../ViewModel/impl/viewModelImpl'
import VisualStyleFn, {
  VisualPropertyName,
  VisualStyle,
} from '../../VisualStyleModel'
import { MappingFunctionType } from '../../VisualStyleModel/VisualMappingFunction'
import { createNewNetworkView } from '../../VisualStyleModel/impl/computeViewUtil'
import {
  CustomGraphicsPositionType,
  CustomGraphicsType,
} from '../../VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { VisualPropertyValueTypeName } from '../../VisualStyleModel/VisualPropertyValueTypeName'
import { Cx2 } from '../Cx2'
import { createCyNetworkFromCx2 } from './converter'
import { exportCyNetworkToCx2 } from './exporter'
import { DEFAULT_STYLE_DEPENDENCIES } from '@/models/VisualStyleModel/impl/styleDependenciesImpl'
import { createStyleSet } from '../../VisualStyleModel/impl/visualStyleSetImpl'

const FIXTURE = resolve(
  __dirname,
  '../../../../test/fixtures/cx2/valid/gal-filtered-chart.valid.cx2',
)

const SLOT_VPS: VisualPropertyName[] = []
for (let i = 1; i <= 9; i++) {
  SLOT_VPS.push(
    `nodeImageChart${i}` as VisualPropertyName,
    `nodeImageChartSize${i}` as VisualPropertyName,
    `nodeImageChartPosition${i}` as VisualPropertyName,
  )
}

const roundTrip = (cyNetwork: CyNetwork): CyNetwork =>
  createCyNetworkFromCx2(
    'round-trip',
    JSON.parse(JSON.stringify(exportCyNetworkToCx2(cyNetwork))) as Cx2,
  )

const aspect = (cx2: any[], key: string): any =>
  cx2.find((a) => a[key] !== undefined)?.[key]

const CORNER: CustomGraphicsPositionType = {
  JUSTIFICATION: 'left',
  MARGIN_X: 3,
  MARGIN_Y: -2,
  ENTITY_ANCHOR: 'NE',
  GRAPHICS_ANCHOR: 'SW',
}

const buildNetwork = (): { cyNetwork: CyNetwork; vs: VisualStyle } => {
  const network: Network = NetworkFn.createNetwork('cg-net')
  NetworkFn.addNode(network, '0')
  NetworkFn.addNode(network, '1')
  const nodeTable = createTable(
    'cg-net-nodes',
    [{ name: 'weight', type: 'double' }],
    new Map([
      ['0', { weight: 10 }],
      ['1', { weight: 20 }],
    ]),
  )
  const edgeTable = createTable('cg-net-edges')
  const vs: VisualStyle = VisualStyleFn.createVisualStyle()
  return {
    vs,
    cyNetwork: {
      network,
      nodeTable,
      edgeTable,
      visualStyle: vs,
      networkViews: [createViewModel(network)],
      networkAttributes: { id: 'cg-net', attributes: {} },
      undoRedoStack: { undoStack: [], redoStack: [] },
    },
  }
}

describe('custom graphics CX2 round-trip', () => {
  it('round-trips every slot of gal-filtered-chart.valid.cx2', () => {
    const cx2 = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Cx2
    const imported = createCyNetworkFromCx2('gal', cx2)
    const reimported = roundTrip(imported)

    // LineChart in slot 6 with a corner anchor survives unchanged.
    expect(reimported.visualStyle.nodeImageChart6.defaultValue).toMatchObject({
      type: 'chart',
      name: 'org.cytoscape.LineChart',
    })
    expect(
      reimported.visualStyle.nodeImageChartPosition6.defaultValue,
    ).toMatchObject({ ENTITY_ANCHOR: 'NW', GRAPHICS_ANCHOR: 'SE' })

    for (const name of SLOT_VPS) {
      const before = imported.visualStyle[name]
      const after = reimported.visualStyle[name]
      expect(after.defaultValue, name).toEqual(before.defaultValue)
      expect(Object.fromEntries(after.bypassMap), name).toEqual(
        Object.fromEntries(before.bypassMap),
      )
    }
    expect(typeof reimported.visualStyle.nodeImageChartSize6.defaultValue).toBe(
      'number',
    )
  })

  it('exports Size and Position mappings when the graphic has none', () => {
    const { cyNetwork, vs } = buildNetwork()
    vs.nodeImageChartSize1.mapping = {
      type: MappingFunctionType.Passthrough,
      attribute: 'weight',
      visualPropertyType: VisualPropertyValueTypeName.Number,
      defaultValue: 50,
    }
    vs.nodeImageChartPosition2.mapping = {
      type: MappingFunctionType.Discrete,
      attribute: 'weight',
      visualPropertyType: VisualPropertyValueTypeName.CustomGraphicPosition,
      defaultValue: vs.nodeImageChartPosition2.defaultValue,
      vpValueMap: new Map([[20, CORNER]]),
    } as any

    const cx2 = exportCyNetworkToCx2(cyNetwork)
    const nodeMapping = aspect(cx2, 'visualProperties')[0].nodeMapping
    expect(nodeMapping.NODE_CUSTOMGRAPHICS_SIZE_1).toMatchObject({
      type: 'PASSTHROUGH',
      definition: { attribute: 'weight' },
    })
    expect(nodeMapping.NODE_CUSTOMGRAPHICS_POSITION_2.type).toBe('DISCRETE')

    const reimported = roundTrip(cyNetwork)
    expect(reimported.visualStyle.nodeImageChartSize1.mapping).toMatchObject({
      type: MappingFunctionType.Passthrough,
      attribute: 'weight',
    })
    const position = reimported.visualStyle.nodeImageChartPosition2
      .mapping as any
    expect(position.type).toBe(MappingFunctionType.Discrete)
    expect(position.vpValueMap.get(20)).toEqual(CORNER)
  })

  it('exports orphan Size and Position bypasses', () => {
    const { cyNetwork, vs } = buildNetwork()
    vs.nodeImageChartSize3.bypassMap.set('1', 80)
    vs.nodeImageChartPosition4.bypassMap.set('0', CORNER)

    const cx2 = exportCyNetworkToCx2(cyNetwork)
    const nodeBypasses = aspect(cx2, 'nodeBypasses')
    expect(nodeBypasses).toContainEqual({
      id: 1,
      v: { NODE_CUSTOMGRAPHICS_SIZE_3: '80.0' },
    })
    expect(nodeBypasses).toContainEqual({
      id: 0,
      v: { NODE_CUSTOMGRAPHICS_POSITION_4: CORNER },
    })

    const reimported = roundTrip(cyNetwork)
    expect(reimported.visualStyle.nodeImageChartSize3.bypassMap.get('1')).toBe(
      80,
    )
    expect(
      reimported.visualStyle.nodeImageChartPosition4.bypassMap.get('0'),
    ).toEqual(CORNER)
  })

  it('keeps a graphic bypass from adding Size and Position bypasses', () => {
    const { cyNetwork, vs } = buildNetwork()
    const pie: CustomGraphicsType = {
      type: 'chart',
      name: 'org.cytoscape.PieChart',
      properties: { cy_dataColumns: ['weight'] },
    } as CustomGraphicsType
    vs.nodeImageChart1.bypassMap.set('1', pie)
    vs.nodeImageChartSize1.mapping = {
      type: MappingFunctionType.Passthrough,
      attribute: 'weight',
      visualPropertyType: VisualPropertyValueTypeName.Number,
      defaultValue: 50,
    }
    vs.nodeImageChartPosition1.mapping = {
      type: MappingFunctionType.Discrete,
      attribute: 'weight',
      visualPropertyType: VisualPropertyValueTypeName.CustomGraphicPosition,
      defaultValue: vs.nodeImageChartPosition1.defaultValue,
      vpValueMap: new Map([[20, CORNER]]),
    } as any

    const cx2 = exportCyNetworkToCx2(cyNetwork)
    expect(aspect(cx2, 'nodeBypasses')).toEqual([
      { id: 1, v: { NODE_CUSTOMGRAPHICS_1: pie } },
    ])

    const reimported = roundTrip(cyNetwork).visualStyle
    expect(reimported.nodeImageChart1.bypassMap.get('1')).toEqual(pie)
    expect(reimported.nodeImageChartSize1.bypassMap.size).toBe(0)
    expect(reimported.nodeImageChartPosition1.bypassMap.size).toBe(0)
    expect(reimported.nodeImageChartSize1.mapping).toMatchObject({
      type: MappingFunctionType.Passthrough,
      attribute: 'weight',
    })
    expect(
      (reimported.nodeImageChartPosition1.mapping as any).vpValueMap.get(20),
    ).toEqual(CORNER)
  })

  it('reads a string-valued graphic as a chart, or keeps the string', () => {
    const { cyNetwork } = buildNetwork()
    const cx2 = JSON.parse(
      JSON.stringify(exportCyNetworkToCx2(cyNetwork)),
    ) as any[]
    aspect(cx2, 'visualProperties')[0].default.node.NODE_CUSTOMGRAPHICS_1 =
      'org.cytoscape.PieChart:{"cy_dataColumns":["weight"],"cy_range":[0,5]}'
    aspect(cx2, 'visualProperties')[0].default.node.NODE_CUSTOMGRAPHICS_2 =
      'not a graphic'
    cx2.find((a) => a.nodeBypasses !== undefined).nodeBypasses = [
      {
        id: 0,
        v: { NODE_CUSTOMGRAPHICS_1: 'org.cytoscape.BarChart:{"cy_a":1}' },
      },
    ]

    const imported = createCyNetworkFromCx2('strings', cx2 as Cx2)
    const style = imported.visualStyle
    expect(style.nodeImageChart1.defaultValue).toEqual({
      type: 'chart',
      name: 'org.cytoscape.PieChart',
      properties: { cy_dataColumns: ['weight'], cy_range: [0, 5] },
    })
    expect(style.nodeImageChart1.bypassMap.get('0')).toEqual({
      type: 'chart',
      name: 'org.cytoscape.BarChart',
      properties: { cy_a: 1 },
    })
    expect(style.nodeImageChart2.defaultValue).toBe('not a graphic')

    const reimported = roundTrip(imported).visualStyle
    for (const name of ['nodeImageChart1', 'nodeImageChart2'] as const) {
      expect(reimported[name].defaultValue, name).toEqual(
        style[name].defaultValue,
      )
      expect(Object.fromEntries(reimported[name].bypassMap), name).toEqual(
        Object.fromEntries(style[name].bypassMap),
      )
    }
  })

  it('keeps full precision of a custom graphics Size', () => {
    const { cyNetwork, vs } = buildNetwork()
    vs.nodeImageChartSize1.defaultValue = 33.25
    vs.nodeImageChartSize1.bypassMap.set('1', 12.125)
    vs.nodeImageChartSize2.defaultValue = 60

    const cx2 = exportCyNetworkToCx2(cyNetwork)
    const nodeDefaults = aspect(cx2, 'visualProperties')[0].default.node
    expect(nodeDefaults.NODE_CUSTOMGRAPHICS_SIZE_1).toBe('33.25')
    // A whole number keeps its `.0`, which Desktop needs to read a Double.
    expect(nodeDefaults.NODE_CUSTOMGRAPHICS_SIZE_2).toBe('60.0')

    const reimported = roundTrip(cyNetwork).visualStyle
    expect(reimported.nodeImageChartSize1.defaultValue).toBe(33.25)
    expect(reimported.nodeImageChartSize1.bypassMap.get('1')).toBe(12.125)
    expect(reimported.nodeImageChartSize2.defaultValue).toBe(60)
  })

  // Cytoscape Desktop maps Image/Chart n and Image/Chart Position n
  // continuously (Tutorial 5 maps Image/Chart 2 from BetweennessCentrality).
  // Each node takes the step value of the last threshold it reaches.
  it('imports, renders and exports continuous custom graphics mappings', () => {
    // Desktop writes every image with an id and a tag
    let nextId = 1
    const image = (url: string): CustomGraphicsType => ({
      type: 'image',
      name: 'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
      properties: { url, id: nextId++, tag: 'bitmap image' } as any,
    })
    const at = (anchor: CustomGraphicsPositionType['ENTITY_ANCHOR']) => ({
      ...CORNER,
      ENTITY_ANCHOR: anchor,
    })
    const graphicMapping = {
      type: 'CONTINUOUS',
      definition: {
        map: [
          {
            max: 10,
            maxVPValue: image('https://e.com/low.png'),
            includeMax: true,
            includeMin: false,
          },
          {
            min: 10,
            max: 20,
            minVPValue: image('https://e.com/a.png'),
            maxVPValue: image('https://e.com/b.png'),
            includeMin: true,
            includeMax: true,
          },
          {
            min: 20,
            minVPValue: image('https://e.com/high.png'),
            includeMin: true,
            includeMax: false,
          },
        ],
        attribute: 'weight',
      },
    }
    const positionMapping = {
      type: 'CONTINUOUS',
      definition: {
        map: [
          { max: 10, maxVPValue: at('N'), includeMax: true, includeMin: false },
          {
            min: 10,
            max: 20,
            minVPValue: at('E'),
            maxVPValue: at('S'),
            includeMin: true,
            includeMax: true,
          },
          { min: 20, minVPValue: at('W'), includeMin: true, includeMax: false },
        ],
        attribute: 'weight',
      },
    }

    const built = buildNetwork().cyNetwork
    NetworkFn.addNode(built.network, '2')
    NetworkFn.addNode(built.network, '3')
    const cyNetwork: CyNetwork = {
      ...built,
      networkViews: [createViewModel(built.network)],
    }
    cyNetwork.nodeTable.rows.set('0', { weight: 5 })
    cyNetwork.nodeTable.rows.set('1', { weight: 15 })
    cyNetwork.nodeTable.rows.set('2', { weight: 20 })
    cyNetwork.nodeTable.rows.set('3', { weight: 25 })
    const cx2 = JSON.parse(JSON.stringify(exportCyNetworkToCx2(cyNetwork)))
    const vps = aspect(cx2, 'visualProperties')[0]
    vps.nodeMapping = {
      ...vps.nodeMapping,
      NODE_CUSTOMGRAPHICS_2: graphicMapping,
      NODE_CUSTOMGRAPHICS_POSITION_2: positionMapping,
    }

    const imported = createCyNetworkFromCx2('q70', cx2 as Cx2)
    expect(imported.visualStyle.nodeImageChart2.mapping?.type).toBe(
      MappingFunctionType.Continuous,
    )
    expect(imported.visualStyle.nodeImageChartPosition2.mapping?.type).toBe(
      MappingFunctionType.Continuous,
    )

    const view = createNewNetworkView(
      imported.network,
      imported.visualStyle,
      imported.nodeTable,
      imported.edgeTable,
    )
    const urlOf = (id: string): string[] =>
      view.nodeViews[id].values.get('backgroundImage' as any) as any
    expect(urlOf('0')).toEqual(['https://e.com/low.png'])
    expect(urlOf('1')).toEqual(['https://e.com/a.png'])
    expect(urlOf('2')).toEqual(['https://e.com/b.png'])
    expect(urlOf('3')).toEqual(['https://e.com/high.png'])
    // Compare by content: each value is a fresh array, so identity always
    // differs. Nodes 0-3 map to anchors N, E, S, W.
    const posOf = (id: string): { x: number; y: number } => {
      const px = (key: string): number => {
        const value = view.nodeViews[id].values.get(key as any) as any
        expect(value).toHaveLength(1)
        return parseFloat(value[0])
      }
      return { x: px('backgroundPositionX'), y: px('backgroundPositionY') }
    }
    const [n, e, s, w] = ['0', '1', '2', '3'].map(posOf)
    expect(n.x).toBe(s.x)
    expect(e.y).toBe(w.y)
    expect(w.x).toBeLessThan(n.x)
    expect(n.x).toBeLessThan(e.x)
    expect(n.y).toBeLessThan(e.y)
    expect(e.y).toBeLessThan(s.y)

    const exported = aspect(
      JSON.parse(JSON.stringify(exportCyNetworkToCx2(imported))),
      'visualProperties',
    )[0].nodeMapping
    expect(exported.NODE_CUSTOMGRAPHICS_2).toEqual(graphicMapping)
    expect(exported.NODE_CUSTOMGRAPHICS_POSITION_2).toEqual(positionMapping)
  })

  it('round-trips nodeCustomGraphicsSizeSync, defaulting to true', () => {
    const { cyNetwork } = buildNetwork()
    const sizeSyncOf = ({ visualStyleSet }: CyNetwork) =>
      visualStyleSet?.styles[visualStyleSet.activeStyleId].dependencies
        ?.nodeCustomGraphicsSizeSync
    expect(sizeSyncOf(roundTrip(cyNetwork))).toBe(true)

    const cx2 = exportCyNetworkToCx2({
      ...cyNetwork,
      visualStyleSet: createStyleSet(cyNetwork.visualStyle, 'Default', {
        ...DEFAULT_STYLE_DEPENDENCIES,
        nodeCustomGraphicsSizeSync: false,
      }),
    })
    expect(
      aspect(cx2, 'visualEditorProperties')[0].properties
        .nodeCustomGraphicsSizeSync,
    ).toBe(false)
    expect(
      sizeSyncOf(createCyNetworkFromCx2('x', JSON.parse(JSON.stringify(cx2)))),
    ).toBe(false)
  })
})
