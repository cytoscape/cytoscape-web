// @vitest-environment node
// A None custom graphic exports as Desktop's NullCustomGraphics and reads back
// as None, in a default, a bypass, a discrete and a continuous mapping.
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { CyNetwork } from '../../CyNetworkModel'
import NetworkFn, { Network } from '../../NetworkModel'
import { ValueTypeName } from '../../TableModel'
import { createTable } from '../../TableModel/impl/inMemoryTable'
import { createViewModel } from '../../ViewModel/impl/viewModelImpl'
import VisualStyleFn, { VisualStyle } from '../../VisualStyleModel'
import { DEFAULT_CUSTOM_GRAPHICS } from '../../VisualStyleModel/impl/defaultVisualStyle'
import {
  ContinuousMappingFunction,
  DiscreteMappingFunction,
  MappingFunctionType,
} from '../../VisualStyleModel/VisualMappingFunction'
import { CustomGraphicsType } from '../../VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { VisualPropertyValueTypeName } from '../../VisualStyleModel/VisualPropertyValueTypeName'
import { Cx2 } from '../Cx2'
import { createCyNetworkFromCx2 } from './converter'
import { exportCyNetworkToCx2 } from './exporter'

const FIXTURE_DIR = resolve(__dirname, '../../../../test/fixtures/cx2/valid')

/** Desktop's null graphic, as the CX2 export writes it. */
const NULL_CX = {
  type: 'image',
  name: 'org.cytoscape.cg.model.NullCustomGraphics',
  properties: { id: 0, url: '[ Remove Graphics ]', tag: '' },
}

const LEGACY_NONE = { type: 'none', name: 'none', properties: {} }

const PIE: CustomGraphicsType = {
  type: 'chart',
  name: 'org.cytoscape.PieChart',
  properties: {
    cy_range: [0, 1],
    cy_colorScheme: 'CUSTOM',
    cy_colors: ['#ff0000', '#00ff00'],
    cy_dataColumns: ['weight'],
  },
}

const buildNetwork = (): { cyNetwork: CyNetwork; vs: VisualStyle } => {
  const network: Network = NetworkFn.createNetwork('none-net')
  NetworkFn.addNode(network, '0')
  NetworkFn.addNode(network, '1')
  const nodeTable = createTable(
    'none-net-nodes',
    [{ name: 'weight', type: 'double' }],
    new Map([
      ['0', { weight: 10 }],
      ['1', { weight: 20 }],
    ]),
  )
  const vs: VisualStyle = VisualStyleFn.createVisualStyle()
  return {
    vs,
    cyNetwork: {
      network,
      nodeTable,
      edgeTable: createTable('none-net-edges'),
      visualStyle: vs,
      networkViews: [createViewModel(network)],
      networkAttributes: { id: 'none-net', attributes: {} },
      undoRedoStack: { undoStack: [], redoStack: [] },
    },
  }
}

const exportJson = (cyNetwork: CyNetwork): any[] =>
  JSON.parse(JSON.stringify(exportCyNetworkToCx2(cyNetwork)))

const importJson = (cx2: any[]): CyNetwork =>
  createCyNetworkFromCx2('none-net', cx2 as Cx2)

const aspect = (cx2: any[], key: string): any =>
  cx2.find((a) => a[key] !== undefined)?.[key]

const graphicKeys = (
  record: Record<string, unknown>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(record ?? {}).filter(([key]) =>
      key.startsWith('NODE_CUSTOMGRAPHICS_'),
    ),
  )

/** The custom graphics content of an export: defaults, mappings, bypasses. */
const graphicParts = (cx2: any[]): unknown => {
  const vps = aspect(cx2, 'visualProperties')[0]
  return {
    defaults: graphicKeys(vps.default.node),
    mappings: graphicKeys(vps.nodeMapping),
    bypasses: (aspect(cx2, 'nodeBypasses') ?? []).map((b: any) => ({
      id: b.id,
      v: graphicKeys(b.v),
    })),
  }
}

const discreteMapping = (): DiscreteMappingFunction => ({
  type: MappingFunctionType.Discrete,
  attribute: 'weight',
  vpValueMap: new Map<number, CustomGraphicsType>([
    [10, DEFAULT_CUSTOM_GRAPHICS],
    [20, PIE],
  ]),
  visualPropertyType: VisualPropertyValueTypeName.CustomGraphic,
  defaultValue: DEFAULT_CUSTOM_GRAPHICS,
  attributeType: ValueTypeName.Double,
})

const continuousMapping = (): ContinuousMappingFunction => ({
  type: MappingFunctionType.Continuous,
  attribute: 'weight',
  visualPropertyType: VisualPropertyValueTypeName.CustomGraphic,
  defaultValue: DEFAULT_CUSTOM_GRAPHICS,
  attributeType: ValueTypeName.Double,
  min: { value: 10, vpValue: DEFAULT_CUSTOM_GRAPHICS, inclusive: true },
  max: { value: 20, vpValue: PIE, inclusive: true },
  controlPoints: [
    { value: 10, vpValue: DEFAULT_CUSTOM_GRAPHICS },
    { value: 15, vpValue: PIE },
    { value: 20, vpValue: DEFAULT_CUSTOM_GRAPHICS },
  ],
  ltMinVpValue: DEFAULT_CUSTOM_GRAPHICS,
  gtMaxVpValue: DEFAULT_CUSTOM_GRAPHICS,
})

describe('None custom graphics in CX2', () => {
  it('writes a None discrete mapping entry as NullCustomGraphics and round-trips it', () => {
    const { cyNetwork, vs } = buildNetwork()
    vs.nodeImageChart1.mapping = discreteMapping()

    const first = exportJson(cyNetwork)
    const map = aspect(first, 'visualProperties')[0].nodeMapping
      .NODE_CUSTOMGRAPHICS_1.definition.map
    expect(map).toEqual([
      { v: 10, vp: NULL_CX },
      { v: 20, vp: PIE },
    ])

    const imported = importJson(first)
    const mapping = imported.visualStyle.nodeImageChart1
      .mapping as DiscreteMappingFunction
    expect(mapping.vpValueMap.get(10)).toEqual(DEFAULT_CUSTOM_GRAPHICS)
    expect(mapping.vpValueMap.get(20)).toEqual(PIE)
    expect(graphicParts(exportJson(imported))).toEqual(graphicParts(first))
  })

  it('writes None continuous regions, ltMin and gtMax as NullCustomGraphics and round-trips them', () => {
    const { cyNetwork, vs } = buildNetwork()
    vs.nodeImageChart2.mapping = continuousMapping()

    const first = exportJson(cyNetwork)
    const map = aspect(first, 'visualProperties')[0].nodeMapping
      .NODE_CUSTOMGRAPHICS_2.definition.map
    expect(map[0].maxVPValue).toEqual(NULL_CX)
    expect(map[1].minVPValue).toEqual(NULL_CX)
    expect(map[1].maxVPValue).toEqual(PIE)
    expect(map[2].maxVPValue).toEqual(NULL_CX)
    expect(map[3].minVPValue).toEqual(NULL_CX)
    expect(JSON.stringify(map)).not.toContain('"none"')

    const imported = importJson(first)
    const mapping = imported.visualStyle.nodeImageChart2
      .mapping as ContinuousMappingFunction
    expect(mapping.ltMinVpValue).toEqual(DEFAULT_CUSTOM_GRAPHICS)
    expect(mapping.gtMaxVpValue).toEqual(DEFAULT_CUSTOM_GRAPHICS)
    expect(mapping.controlPoints.map((point) => point.vpValue)).toEqual([
      DEFAULT_CUSTOM_GRAPHICS,
      PIE,
      DEFAULT_CUSTOM_GRAPHICS,
    ])
    expect(graphicParts(exportJson(imported))).toEqual(graphicParts(first))
  })

  it('writes a None bypass as NullCustomGraphics and round-trips it', () => {
    const { cyNetwork, vs } = buildNetwork()
    vs.nodeImageChart3.defaultValue = PIE
    vs.nodeImageChart3.bypassMap.set('1', DEFAULT_CUSTOM_GRAPHICS)

    const first = exportJson(cyNetwork)
    const bypass = aspect(first, 'nodeBypasses').find((b: any) => b.id === 1)
    expect(bypass.v.NODE_CUSTOMGRAPHICS_3).toEqual(NULL_CX)

    const imported = importJson(first)
    expect(imported.visualStyle.nodeImageChart3.bypassMap.get('1')).toEqual(
      DEFAULT_CUSTOM_GRAPHICS,
    )
    expect(imported.visualStyle.nodeImageChart3.defaultValue).toEqual(PIE)
    expect(graphicParts(exportJson(imported))).toEqual(graphicParts(first))
  })

  it('writes the None default of a slot in use as NullCustomGraphics and round-trips it', () => {
    const { cyNetwork, vs } = buildNetwork()
    vs.nodeImageChart1.mapping = discreteMapping()
    vs.nodeImageChart4.bypassMap.set('0', PIE)

    const first = exportJson(cyNetwork)
    const defaults = aspect(first, 'visualProperties')[0].default.node
    expect(defaults.NODE_CUSTOMGRAPHICS_1).toEqual(NULL_CX)
    expect(defaults.NODE_CUSTOMGRAPHICS_4).toEqual(NULL_CX)
    // An unused slot writes nothing.
    expect(defaults).not.toHaveProperty('NODE_CUSTOMGRAPHICS_2')
    expect(defaults).not.toHaveProperty('NODE_CUSTOMGRAPHICS_SIZE_2')

    const imported = importJson(first)
    expect(imported.visualStyle.nodeImageChart1.defaultValue).toEqual(
      DEFAULT_CUSTOM_GRAPHICS,
    )
    expect(imported.visualStyle.nodeImageChart4.defaultValue).toEqual(
      DEFAULT_CUSTOM_GRAPHICS,
    )
    expect(graphicParts(exportJson(imported))).toEqual(graphicParts(first))
  })

  it('writes no NullCustomGraphics for a style without custom graphics', () => {
    const { cyNetwork } = buildNetwork()
    expect(JSON.stringify(exportJson(cyNetwork))).not.toContain(
      'NullCustomGraphics',
    )
  })

  it.each([
    ['Desktop form', NULL_CX],
    [
      'Desktop form with another id',
      { ...NULL_CX, properties: { id: 7, url: 'x', tag: 'y' } },
    ],
    [
      'older Desktop class, chart type, no properties',
      {
        type: 'chart',
        name: 'org.cytoscape.ding.customgraphics.NullCustomGraphics',
      },
    ],
    [
      'CX1 string',
      'org.cytoscape.cg.model.NullCustomGraphics,0,[ Remove Graphics ],',
    ],
    [
      'older CX1 string',
      'org.cytoscape.ding.customgraphics.NullCustomGraphics,0,[ Remove Graphics ],',
    ],
    ['Cytoscape Web none', LEGACY_NONE],
  ])(
    'imports %s as None everywhere and re-exports NullCustomGraphics',
    (_label, written) => {
      const { cyNetwork, vs } = buildNetwork()
      vs.nodeImageChart1.mapping = discreteMapping()
      vs.nodeImageChart2.mapping = continuousMapping()
      vs.nodeImageChart3.defaultValue = PIE
      vs.nodeImageChart3.bypassMap.set('1', DEFAULT_CUSTOM_GRAPHICS)
      const expected = exportJson(cyNetwork)

      // Rewrite each exported null graphic as the form under test.
      const file = JSON.parse(
        JSON.stringify(expected).replaceAll(
          JSON.stringify(NULL_CX),
          JSON.stringify(written),
        ),
      )
      expect(JSON.stringify(expected)).toContain('NullCustomGraphics')

      const imported = importJson(file)
      const style = imported.visualStyle
      expect(style.nodeImageChart1.defaultValue).toEqual(
        DEFAULT_CUSTOM_GRAPHICS,
      )
      expect(
        (
          style.nodeImageChart1.mapping as DiscreteMappingFunction
        ).vpValueMap.get(10),
      ).toEqual(DEFAULT_CUSTOM_GRAPHICS)
      const continuous = style.nodeImageChart2
        .mapping as ContinuousMappingFunction
      expect(continuous.ltMinVpValue).toEqual(DEFAULT_CUSTOM_GRAPHICS)
      expect(continuous.gtMaxVpValue).toEqual(DEFAULT_CUSTOM_GRAPHICS)
      expect(continuous.controlPoints[0].vpValue).toEqual(
        DEFAULT_CUSTOM_GRAPHICS,
      )
      expect(style.nodeImageChart3.bypassMap.get('1')).toEqual(
        DEFAULT_CUSTOM_GRAPHICS,
      )

      expect(graphicParts(exportJson(imported))).toEqual(graphicParts(expected))
    },
  )

  it('exports each fixture without NullCustomGraphics unless a slot is in use', () => {
    const files = readdirSync(FIXTURE_DIR).filter((f) => f.endsWith('.cx2'))
    expect(files.length).toBeGreaterThan(10)
    for (const file of files) {
      const cx2 = JSON.parse(
        readFileSync(resolve(FIXTURE_DIR, file), 'utf8'),
      ) as Cx2
      const imported = createCyNetworkFromCx2(file, cx2)
      const style = imported.visualStyle
      const slotsInUse: string[] = []
      for (let i = 1; i <= 9; i++) {
        const vp = style[`nodeImageChart${i}` as 'nodeImageChart1']
        if (vp.mapping !== undefined || vp.bypassMap.size > 0) {
          slotsInUse.push(`NODE_CUSTOMGRAPHICS_${i}`)
        }
      }
      const defaults = aspect(exportJson(imported), 'visualProperties')[0]
        .default.node
      const nullDefaults = Object.keys(defaults).filter(
        (key) =>
          (defaults[key] as { name?: string })?.name ===
          'org.cytoscape.cg.model.NullCustomGraphics',
      )
      // Only the None default of a slot with a mapping or bypass is new.
      for (const key of nullDefaults) {
        expect(slotsInUse, `${file} ${key}`).toContain(key)
      }
      if (slotsInUse.length === 0) {
        expect(JSON.stringify(exportJson(imported)), file).not.toContain(
          'NullCustomGraphics',
        )
      }
    }
  }, 60_000)
})
