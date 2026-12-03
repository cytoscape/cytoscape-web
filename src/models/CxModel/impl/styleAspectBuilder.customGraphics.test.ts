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
import { CustomGraphicsPositionType } from '../../VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { VisualPropertyValueTypeName } from '../../VisualStyleModel/VisualPropertyValueTypeName'
import { Cx2 } from '../Cx2'
import { createCyNetworkFromCx2 } from './converter'
import { exportCyNetworkToCx2 } from './exporter'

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

  it('round-trips nodeCustomGraphicsSizeSync, defaulting to true', () => {
    const { cyNetwork } = buildNetwork()
    expect(
      roundTrip(cyNetwork).visualStyleOptions?.visualEditorProperties
        .nodeCustomGraphicsSizeSync,
    ).toBe(true)

    const visualEditorProperties = {
      nodeSizeLocked: false,
      arrowColorMatchesEdge: false,
      nodeCustomGraphicsSizeSync: false,
      tableDisplayConfiguration: {
        nodeTable: { columnConfiguration: [] },
        edgeTable: { columnConfiguration: [] },
      },
    }
    const cx2 = exportCyNetworkToCx2({
      ...cyNetwork,
      visualStyleOptions: { visualEditorProperties },
    })
    expect(
      aspect(cx2, 'visualEditorProperties')[0].properties
        .nodeCustomGraphicsSizeSync,
    ).toBe(false)
    expect(
      createCyNetworkFromCx2('x', JSON.parse(JSON.stringify(cx2)))
        .visualStyleOptions?.visualEditorProperties.nodeCustomGraphicsSizeSync,
    ).toBe(false)
  })
})
