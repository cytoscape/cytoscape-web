// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { CyNetwork } from '../../CyNetworkModel'
import { Network } from '../../NetworkModel'
import NetworkFn from '../../NetworkModel'
import { NetworkAttributes } from '../../NetworkModel'
import { NetworkSummary } from '../../NetworkSummaryModel'
import { createNetworkSummary } from '../../NetworkSummaryModel/impl/networkSummaryImpl'
import { createTable } from '../../TableModel/impl/inMemoryTable'
import { NetworkView } from '../../ViewModel'
import { createViewModel } from '../../ViewModel/impl/viewModelImpl'
import { VisualStyle } from '../../VisualStyleModel'
import VisualStyleFn from '../../VisualStyleModel'
import {
  setBypass,
  setDefault,
  setMapping,
} from '../../VisualStyleModel/impl/visualStyleImpl'
import { PassthroughMappingFunction } from '../../VisualStyleModel/VisualMappingFunction'
import { MappingFunctionType } from '../../VisualStyleModel/VisualMappingFunction'
import { CustomGraphicsType } from '../../VisualStyleModel/VisualPropertyValue'
import { VisualPropertyValueTypeName } from '../../VisualStyleModel/VisualPropertyValueTypeName'
import { Cx2 } from '../Cx2'
import { createCyNetworkFromCx2 } from './converter'
import { exportCyNetworkToCx2 } from './exporter'
import { createStyleSet } from '../../VisualStyleModel/impl/visualStyleSetImpl'

// to run these: npx jest src/models/CxModel/impl/exporter.test.ts

describe('exporter', () => {
  describe('exportCyNetworkToCx2', () => {
    it('should export a minimal CyNetwork to CX2 format', () => {
      const networkId = 'test-network-1'
      const network: Network = NetworkFn.createNetwork(networkId)
      const nodeTable = createTable(`${networkId}-nodes`)
      const edgeTable = createTable(`${networkId}-edges`)
      const visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
      const networkView: NetworkView = createViewModel(network)
      const networkAttributes: NetworkAttributes = {
        id: networkId,
        attributes: {},
      }

      const cyNetwork: CyNetwork = {
        network,
        nodeTable,
        edgeTable,
        visualStyle,
        networkViews: [networkView],
        networkAttributes,
        undoRedoStack: {
          undoStack: [],
          redoStack: [],
        },
      }

      const cx2 = exportCyNetworkToCx2(cyNetwork)

      expect(Array.isArray(cx2)).toBe(true)
      expect(cx2[0]).toHaveProperty('CXVersion')
      expect(cx2[0].CXVersion).toBe('2.0')

      // Check for status
      const statusAspect = cx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'status'),
      )
      expect(statusAspect).toBeDefined()
      if (statusAspect) {
        expect(statusAspect.status[0].success).toBe(true)
      }
    })

    it('declares a stored __Annotations list typed string as list_of_string', () => {
      const networkId = 'test-network-annotations'
      const network: Network = NetworkFn.createNetwork(networkId)
      const cyNetwork: CyNetwork = {
        network,
        nodeTable: createTable(`${networkId}-nodes`),
        edgeTable: createTable(`${networkId}-edges`),
        visualStyle: VisualStyleFn.createVisualStyle(),
        networkViews: [createViewModel(network)],
        undoRedoStack: { undoStack: [], redoStack: [] },
      }
      const summary = {
        name: 'n',
        properties: [
          {
            predicateString: '__Annotations',
            value: ['a=1', 'b=2'],
            dataType: 'string',
            subNetworkId: null,
          },
          {
            predicateString: 'note',
            value: 'plain',
            dataType: 'string',
            subNetworkId: null,
          },
        ],
      } as any

      const cx2 = exportCyNetworkToCx2(cyNetwork, summary)

      const declarations = cx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'attributeDeclarations'),
      ).attributeDeclarations[0].networkAttributes
      const attributes = cx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'networkAttributes'),
      ).networkAttributes[0]
      expect(declarations.__Annotations).toEqual({ d: 'list_of_string' })
      expect(attributes.__Annotations).toEqual(['a=1', 'b=2'])
      expect(declarations.note).toEqual({ d: 'string' })
    })

    it('should export a CyNetwork with nodes and edges to CX2 format', () => {
      const networkId = 'test-network-2'

      // Create a simple network with nodes and edges
      const network = NetworkFn.createNetworkFromLists(
        networkId,
        [{ id: '1' }, { id: '2' }, { id: '3' }],
        [
          { id: 'e1', s: '1', t: '2' },
          { id: 'e2', s: '2', t: '3' },
        ],
      )

      const nodeTable = createTable(`${networkId}-nodes`)
      const edgeTable = createTable(`${networkId}-edges`)
      const visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
      const networkView: NetworkView = createViewModel(network)
      const networkAttributes: NetworkAttributes = {
        id: networkId,
        attributes: {},
      }

      const cyNetwork: CyNetwork = {
        network,
        nodeTable,
        edgeTable,
        visualStyle,
        networkViews: [networkView],
        networkAttributes,
        undoRedoStack: {
          undoStack: [],
          redoStack: [],
        },
      }

      const cx2 = exportCyNetworkToCx2(cyNetwork)

      // Check for nodes aspect
      const nodesAspect = cx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'nodes'),
      )
      expect(nodesAspect).toBeDefined()
      if (nodesAspect) {
        expect(nodesAspect.nodes).toHaveLength(3)
        expect(nodesAspect.nodes[0]).toHaveProperty('id')
      }

      // Check for edges aspect
      const edgesAspect = cx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'edges'),
      )
      expect(edgesAspect).toBeDefined()
      if (edgesAspect) {
        expect(edgesAspect.edges).toHaveLength(2)
        expect(edgesAspect.edges[0]).toHaveProperty('id')
        expect(edgesAspect.edges[0]).toHaveProperty('s')
        expect(edgesAspect.edges[0]).toHaveProperty('t')
      }
    })

    it('should export a CyNetwork with network attributes to CX2 format', () => {
      const networkId = 'test-network-3'
      const network: Network = NetworkFn.createNetwork(networkId)
      const nodeTable = createTable(`${networkId}-nodes`)
      const edgeTable = createTable(`${networkId}-edges`)
      const visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
      const networkView: NetworkView = createViewModel(network)
      const networkAttributes: NetworkAttributes = {
        id: networkId,
        attributes: {
          name: 'Test Network',
          version: '1.0',
          description: 'A test network',
        },
      }

      const cyNetwork: CyNetwork = {
        network,
        nodeTable,
        edgeTable,
        visualStyle,
        networkViews: [networkView],
        networkAttributes,
        undoRedoStack: {
          undoStack: [],
          redoStack: [],
        },
      }

      const cx2 = exportCyNetworkToCx2(cyNetwork)

      // Check for network attributes
      const networkAttributesAspect = cx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'networkAttributes'),
      )
      expect(networkAttributesAspect).toBeDefined()
      if (networkAttributesAspect) {
        expect(networkAttributesAspect.networkAttributes[0]).toHaveProperty(
          'name',
        )
        expect(networkAttributesAspect.networkAttributes[0].name).toBe(
          'Test Network',
        )
        expect(networkAttributesAspect.networkAttributes[0].version).toBe('1.0')
        expect(networkAttributesAspect.networkAttributes[0].description).toBe(
          'A test network',
        )
      }
    })

    it('should export a CyNetwork with network name from summary', () => {
      const networkId = 'test-network-4'
      const network: Network = NetworkFn.createNetwork(networkId)
      const nodeTable = createTable(`${networkId}-nodes`)
      const edgeTable = createTable(`${networkId}-edges`)
      const visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
      const networkView: NetworkView = createViewModel(network)
      const networkAttributes: NetworkAttributes = {
        id: networkId,
        attributes: {},
      }

      const summary: NetworkSummary = createNetworkSummary({
        networkId: network.id,
        name: 'Test Network from Summary',
        description: 'Description from summary',
      })
      summary.version = '2.0'

      const cyNetwork: CyNetwork = {
        network,
        nodeTable,
        edgeTable,
        visualStyle,
        networkViews: [networkView],
        networkAttributes,
        undoRedoStack: {
          undoStack: [],
          redoStack: [],
        },
      }

      const cx2 = exportCyNetworkToCx2(cyNetwork, summary)

      // Check for network attributes
      const networkAttributesAspect = cx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'networkAttributes'),
      )
      expect(networkAttributesAspect).toBeDefined()
      if (networkAttributesAspect) {
        expect(networkAttributesAspect.networkAttributes[0].name).toBe(
          'Test Network from Summary',
        )
        expect(networkAttributesAspect.networkAttributes[0].description).toBe(
          'Description from summary',
        )
        expect(networkAttributesAspect.networkAttributes[0].version).toBe('2.0')
      }
    })

    it('should export a CyNetwork with visual editor properties', () => {
      const networkId = 'test-network-5'
      const network: Network = NetworkFn.createNetwork(networkId)
      const nodeTable = createTable(`${networkId}-nodes`)
      const edgeTable = createTable(`${networkId}-edges`)
      const visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
      const networkView: NetworkView = createViewModel(network)
      const networkAttributes: NetworkAttributes = {
        id: networkId,
        attributes: {},
      }

      const cyNetwork: CyNetwork = {
        network,
        nodeTable,
        edgeTable,
        visualStyle,
        networkViews: [networkView],
        networkAttributes,
        visualStyleOptions: {
          visualEditorProperties: {
            tableDisplayConfiguration: {
              nodeTable: {
                columnConfiguration: [{ attributeName: 'name', visible: true }],
              },
              edgeTable: {
                columnConfiguration: [
                  { attributeName: 'weight', visible: true },
                ],
              },
            },
          },
        },
        undoRedoStack: {
          undoStack: [],
          redoStack: [],
        },
      }

      cyNetwork.visualStyleSet = createStyleSet(visualStyle, 'Default', {
        nodeSizeLocked: true,
        arrowColorMatchesEdge: false,
        nodeCustomGraphicsSizeSync: false,
      })

      const cx2 = exportCyNetworkToCx2(cyNetwork)

      // Check for visual editor properties
      const visualEditorPropertiesAspect = cx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'visualEditorProperties'),
      )
      expect(visualEditorPropertiesAspect).toBeDefined()
      if (visualEditorPropertiesAspect) {
        expect(
          visualEditorPropertiesAspect.visualEditorProperties[0].properties
            .nodeSizeLocked,
        ).toBe(true)
        expect(
          visualEditorPropertiesAspect.visualEditorProperties[0].properties
            .arrowColorMatchesEdge,
        ).toBe(false)
        expect(
          visualEditorPropertiesAspect.visualEditorProperties[0].properties
            .nodeCustomGraphicsSizeSync,
        ).toBe(false)
      }
    })

    it('should export a CyNetwork with optional aspects', () => {
      const networkId = 'test-network-6'
      const network: Network = NetworkFn.createNetwork(networkId)
      const nodeTable = createTable(`${networkId}-nodes`)
      const edgeTable = createTable(`${networkId}-edges`)
      const visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
      const networkView: NetworkView = createViewModel(network)
      const networkAttributes: NetworkAttributes = {
        id: networkId,
        attributes: {},
      }

      const cyNetwork: CyNetwork = {
        network,
        nodeTable,
        edgeTable,
        visualStyle,
        networkViews: [networkView],
        networkAttributes,
        otherAspects: [
          {
            customAspect: [{ data: 'value' }],
          },
        ],
        undoRedoStack: {
          undoStack: [],
          redoStack: [],
        },
      }

      const cx2 = exportCyNetworkToCx2(cyNetwork)

      // Check for custom aspect
      const customAspect = cx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'customAspect'),
      )
      expect(customAspect).toBeDefined()
      if (customAspect) {
        expect(customAspect.customAspect[0].data).toBe('value')
      }
    })

    it('keeps every opaque aspect when one object holds them all', () => {
      const networkId = 'test-network-opaque'
      const network: Network = NetworkFn.createNetwork(networkId)
      // The shape of an OpaqueAspectStore record: one object, many aspects.
      const storeRecord = {
        myAspect: [{ a: 1 }],
        filterWidgets: [{ b: 2 }],
        cyAppData: [{ c: 3 }],
        emptyAspect: [],
        lastAspect: [{ e: 5 }, { f: 6 }],
      }
      const cyNetwork: CyNetwork = {
        network,
        nodeTable: createTable(`${networkId}-nodes`),
        edgeTable: createTable(`${networkId}-edges`),
        visualStyle: VisualStyleFn.createVisualStyle(),
        networkViews: [createViewModel(network)],
        networkAttributes: { id: networkId, attributes: {} },
        otherAspects: [storeRecord],
        undoRedoStack: { undoStack: [], redoStack: [] },
      }

      const cx2 = exportCyNetworkToCx2(cyNetwork)

      for (const [name, data] of Object.entries(storeRecord)) {
        const exported = cx2.filter((aspect: any) =>
          Object.hasOwn(aspect, name),
        )
        expect(exported).toEqual([{ [name]: data }])
      }

      // Round trip: the import reads all five back.
      const imported = createCyNetworkFromCx2('round-trip', cx2 as Cx2)
      const importedRecord = Object.assign({}, ...(imported.otherAspects ?? []))
      expect(importedRecord).toEqual(storeRecord)
    })

    it('keeps every opaque aspect when each has its own object', () => {
      const networkId = 'test-network-opaque-list'
      const network: Network = NetworkFn.createNetwork(networkId)
      const cyNetwork: CyNetwork = {
        network,
        nodeTable: createTable(`${networkId}-nodes`),
        edgeTable: createTable(`${networkId}-edges`),
        visualStyle: VisualStyleFn.createVisualStyle(),
        networkViews: [createViewModel(network)],
        networkAttributes: { id: networkId, attributes: {} },
        otherAspects: [{ one: [{ a: 1 }] }, {}, { two: [{ b: 2 }] }],
        undoRedoStack: { undoStack: [], redoStack: [] },
      }

      const cx2 = exportCyNetworkToCx2(cyNetwork)
      const names = cx2.flatMap((aspect: any) => Object.keys(aspect))

      expect(names.filter((n: string) => n === 'one')).toHaveLength(1)
      expect(names.filter((n: string) => n === 'two')).toHaveLength(1)
      expect(names).not.toContain('aspect1')
    })

    it('should export a CyNetwork with node positions from network view', () => {
      const networkId = 'test-network-7'
      const network = NetworkFn.createNetworkFromLists(
        networkId,
        [{ id: '1' }, { id: '2' }],
        [{ id: 'e1', s: '1', t: '2' }],
      )

      const nodeTable = createTable(`${networkId}-nodes`)
      const edgeTable = createTable(`${networkId}-edges`)
      const visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
      const networkView: NetworkView = createViewModel(network)

      // Set node positions
      networkView.nodeViews['1'].x = 10
      networkView.nodeViews['1'].y = 20
      networkView.nodeViews['2'].x = 30
      networkView.nodeViews['2'].y = 40

      const networkAttributes: NetworkAttributes = {
        id: networkId,
        attributes: {},
      }

      const cyNetwork: CyNetwork = {
        network,
        nodeTable,
        edgeTable,
        visualStyle,
        networkViews: [networkView],
        networkAttributes,
        undoRedoStack: {
          undoStack: [],
          redoStack: [],
        },
      }

      const cx2 = exportCyNetworkToCx2(cyNetwork)

      // Check for nodes with positions
      const nodesAspect = cx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'nodes'),
      )
      expect(nodesAspect).toBeDefined()
      if (nodesAspect) {
        const node1 = nodesAspect.nodes.find((n: any) => n.id === 1)
        expect(node1).toBeDefined()
        if (node1) {
          expect(node1.x).toBe(10)
          expect(node1.y).toBe(20)
        }
        const node2 = nodesAspect.nodes.find((n: any) => n.id === 2)
        expect(node2).toBeDefined()
        if (node2) {
          expect(node2.x).toBe(30)
          expect(node2.y).toBe(40)
        }
      }
    })

    it('exports z only for nodes that have one (#1057)', () => {
      const networkId = 'test-network-z'
      const network = NetworkFn.createNetworkFromLists(
        networkId,
        [{ id: '1' }, { id: '2' }],
        [],
      )
      const networkView: NetworkView = createViewModel(network)
      networkView.nodeViews['1'].x = 10
      networkView.nodeViews['1'].y = 20
      networkView.nodeViews['1'].z = 30

      const cx2 = exportCyNetworkToCx2({
        network,
        nodeTable: createTable(`${networkId}-nodes`),
        edgeTable: createTable(`${networkId}-edges`),
        visualStyle: VisualStyleFn.createVisualStyle(),
        networkViews: [networkView],
        undoRedoStack: { undoStack: [], redoStack: [] },
      })
      const { nodes } = cx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'nodes'),
      )
      const node1 = nodes.find((n: any) => n.id === 1)
      const node2 = nodes.find((n: any) => n.id === 2)
      expect(node1).toMatchObject({ x: 10, y: 20, z: 30 })
      expect(Object.prototype.hasOwnProperty.call(node2, 'z')).toBe(false)

      // And it survives the round-trip back into a view model.
      const back = createCyNetworkFromCx2('copy', cx2 as Cx2)
      expect(back.networkViews[0].nodeViews['1'].z).toBe(30)
      expect(back.networkViews[0].nodeViews['2'].z).toBeUndefined()
    })

    it('should export a CyNetwork with attribute declarations', () => {
      const networkId = 'test-network-8'
      const network = NetworkFn.createNetworkFromLists(
        networkId,
        [{ id: '1' }, { id: '2' }],
        [{ id: 'e1', s: '1', t: '2' }],
      )

      const nodeTable = createTable(`${networkId}-nodes`)
      const edgeTable = createTable(`${networkId}-edges`)

      // Add columns to tables
      nodeTable.columns.push({
        name: 'name',
        type: 'string',
      })
      nodeTable.columns.push({
        name: 'score',
        type: 'double',
      })

      edgeTable.columns.push({
        name: 'weight',
        type: 'double',
      })

      const visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
      const networkView: NetworkView = createViewModel(network)
      const networkAttributes: NetworkAttributes = {
        id: networkId,
        attributes: {},
      }

      const cyNetwork: CyNetwork = {
        network,
        nodeTable,
        edgeTable,
        visualStyle,
        networkViews: [networkView],
        networkAttributes,
        undoRedoStack: {
          undoStack: [],
          redoStack: [],
        },
      }

      const cx2 = exportCyNetworkToCx2(cyNetwork)

      // Check for attribute declarations
      const attributeDeclarationsAspect = cx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'attributeDeclarations'),
      )
      expect(attributeDeclarationsAspect).toBeDefined()
      if (attributeDeclarationsAspect) {
        expect(
          attributeDeclarationsAspect.attributeDeclarations[0].nodes,
        ).toHaveProperty('name')
        expect(
          attributeDeclarationsAspect.attributeDeclarations[0].nodes,
        ).toHaveProperty('score')
        expect(
          attributeDeclarationsAspect.attributeDeclarations[0].edges,
        ).toHaveProperty('weight')
      }
    })

    it('should round-trip a CyNetwork through CX2 format', () => {
      const networkId = 'test-network-roundtrip'
      const originalCx2: Cx2 = [
        { CXVersion: '2.0' },
        {
          metaData: [
            { name: 'nodes', elementCount: 2 },
            { name: 'edges', elementCount: 1 },
            { name: 'networkAttributes', elementCount: 1 },
          ],
        },
        {
          attributeDeclarations: [
            {
              nodes: {
                name: { d: 'string' },
                score: { d: 'double' },
              },
              edges: {
                weight: { d: 'double' },
              },
              networkAttributes: {
                name: { d: 'string' },
              },
            },
          ],
        },
        {
          networkAttributes: [
            {
              name: 'Roundtrip Test Network',
              version: '1.0',
            },
          ],
        },
        {
          nodes: [
            {
              id: 1,
              x: 10,
              y: 20,
              v: {
                name: 'Node1',
                score: 0.5,
              },
            },
            {
              id: 2,
              x: 30,
              y: 40,
              v: {
                name: 'Node2',
                score: 0.8,
              },
            },
          ],
        },
        {
          edges: [
            {
              id: 1,
              s: 1,
              t: 2,
              v: {
                weight: 0.7,
              },
            },
          ],
        },
        {
          status: [{ success: true }],
        },
      ]

      // Convert to CyNetwork
      const cyNetwork = createCyNetworkFromCx2(networkId, originalCx2)

      // Export back to CX2
      const exportedCx2 = exportCyNetworkToCx2(cyNetwork)

      // Verify basic structure
      expect(exportedCx2[0]).toHaveProperty('CXVersion')
      expect(exportedCx2[0].CXVersion).toBe('2.0')

      // Verify nodes exist
      const nodesAspect = exportedCx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'nodes'),
      )
      expect(nodesAspect).toBeDefined()
      if (nodesAspect) {
        expect(nodesAspect.nodes).toHaveLength(2)
      }

      // Verify edges exist
      const edgesAspect = exportedCx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'edges'),
      )
      expect(edgesAspect).toBeDefined()
      if (edgesAspect) {
        expect(edgesAspect.edges).toHaveLength(1)
      }

      // Verify network attributes exist
      const networkAttributesAspect = exportedCx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'networkAttributes'),
      )
      expect(networkAttributesAspect).toBeDefined()
      if (networkAttributesAspect) {
        expect(networkAttributesAspect.networkAttributes[0]).toHaveProperty(
          'name',
        )
      }
    })

    it('should use networkName parameter to override network name', () => {
      const networkId = 'test-network-name-override'
      const network: Network = NetworkFn.createNetwork(networkId)
      const nodeTable = createTable(`${networkId}-nodes`)
      const edgeTable = createTable(`${networkId}-edges`)
      const visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
      const networkView: NetworkView = createViewModel(network)
      const networkAttributes: NetworkAttributes = {
        id: networkId,
        attributes: {
          name: 'Original Name',
        },
      }

      const summary: NetworkSummary = createNetworkSummary({
        networkId: network.id,
        name: 'Summary Name',
      })

      const cyNetwork: CyNetwork = {
        network,
        nodeTable,
        edgeTable,
        visualStyle,
        networkViews: [networkView],
        networkAttributes,
        undoRedoStack: {
          undoStack: [],
          redoStack: [],
        },
      }

      const cx2 = exportCyNetworkToCx2(cyNetwork, summary, 'Override Name')

      // Check that override name is used
      const networkAttributesAspect = cx2.find((aspect: any) =>
        Object.prototype.hasOwnProperty.call(aspect, 'networkAttributes'),
      )
      expect(networkAttributesAspect).toBeDefined()
      if (networkAttributesAspect) {
        expect(networkAttributesAspect.networkAttributes[0].name).toBe(
          'Override Name',
        )
      }
    })

    describe('custom graphics export', () => {
      it('should exclude custom graphics with DEFAULT_CUSTOM_GRAPHICS from defaults', () => {
        const networkId = 'test-network-custom-graphics-default'
        const network: Network = NetworkFn.createNetwork(networkId)
        const nodeTable = createTable(`${networkId}-nodes`)
        const edgeTable = createTable(`${networkId}-edges`)
        const visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
        const networkView: NetworkView = createViewModel(network)
        const networkAttributes: NetworkAttributes = {
          id: networkId,
          attributes: {},
        }

        const cyNetwork: CyNetwork = {
          network,
          nodeTable,
          edgeTable,
          visualStyle,
          networkViews: [networkView],
          networkAttributes,
          undoRedoStack: {
            undoStack: [],
            redoStack: [],
          },
        }

        const cx2 = exportCyNetworkToCx2(cyNetwork)

        // Check visual properties defaults
        const visualPropertiesAspect = cx2.find((aspect: any) =>
          Object.prototype.hasOwnProperty.call(aspect, 'visualProperties'),
        )
        expect(visualPropertiesAspect).toBeDefined()
        if (visualPropertiesAspect) {
          const nodeDefaults =
            visualPropertiesAspect.visualProperties[0].default.node
          // Custom graphics with DEFAULT_CUSTOM_GRAPHICS should not be in defaults
          expect(nodeDefaults).not.toHaveProperty('NODE_CUSTOMGRAPHICS_1')
        }
      })

      it('should include custom graphics with pie chart in defaults', () => {
        const networkId = 'test-network-custom-graphics-pie'
        const network: Network = NetworkFn.createNetwork(networkId)
        const nodeTable = createTable(`${networkId}-nodes`)
        const edgeTable = createTable(`${networkId}-edges`)
        let visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
        const networkView: NetworkView = createViewModel(network)
        const networkAttributes: NetworkAttributes = {
          id: networkId,
          attributes: {},
        }

        // Set a pie chart as default for nodeImageChart1
        const pieChart: CustomGraphicsType = {
          type: 'chart',
          name: 'org.cytoscape.PieChart',
          properties: {
            cy_range: [0, 100],
            cy_colorScheme: 'test',
            cy_startAngle: 0,
            cy_colors: ['#FF0000', '#00FF00'],
            cy_dataColumns: ['col1', 'col2'],
          },
        }

        visualStyle = setDefault(visualStyle, 'nodeImageChart1', pieChart)

        const cyNetwork: CyNetwork = {
          network,
          nodeTable,
          edgeTable,
          visualStyle,
          networkViews: [networkView],
          networkAttributes,
          undoRedoStack: {
            undoStack: [],
            redoStack: [],
          },
        }

        const cx2 = exportCyNetworkToCx2(cyNetwork)

        // Check visual properties defaults
        const visualPropertiesAspect = cx2.find((aspect: any) =>
          Object.prototype.hasOwnProperty.call(aspect, 'visualProperties'),
        )
        expect(visualPropertiesAspect).toBeDefined()
        if (visualPropertiesAspect) {
          const nodeDefaults =
            visualPropertiesAspect.visualProperties[0].default.node
          // Custom graphics with pie chart should be in defaults
          expect(nodeDefaults).toHaveProperty('NODE_CUSTOMGRAPHICS_1')
          // Size and position should also be included
          expect(nodeDefaults).toHaveProperty('NODE_CUSTOMGRAPHICS_SIZE_1')
          expect(nodeDefaults).toHaveProperty('NODE_CUSTOMGRAPHICS_POSITION_1')
        }
      })

      it.each([
        ['an unknown image class', { data: 'abc' }],
        ['an unknown image class with a non-string url', { url: 42 }],
      ])('exports %s unchanged', (_label, properties) => {
        const networkId = 'test-network-custom-graphics-unknown-image'
        const network: Network = NetworkFn.createNetwork(networkId)
        const unknownImage = {
          type: 'image',
          name: 'org.example.CustomImage',
          properties,
        } as unknown as CustomGraphicsType
        const visualStyle = setDefault(
          VisualStyleFn.createVisualStyle(),
          'nodeImageChart1',
          unknownImage,
        )
        const cyNetwork: CyNetwork = {
          network,
          nodeTable: createTable(`${networkId}-nodes`),
          edgeTable: createTable(`${networkId}-edges`),
          visualStyle,
          networkViews: [createViewModel(network)],
          networkAttributes: { id: networkId, attributes: {} },
          undoRedoStack: { undoStack: [], redoStack: [] },
        }

        const cx2 = exportCyNetworkToCx2(cyNetwork)

        const visualPropertiesAspect: any = cx2.find((aspect: any) =>
          Object.prototype.hasOwnProperty.call(aspect, 'visualProperties'),
        )
        expect(
          visualPropertiesAspect.visualProperties[0].default.node
            .NODE_CUSTOMGRAPHICS_1,
        ).toEqual(unknownImage)
      })

      it('should include custom graphics with mappings in mappings', () => {
        const networkId = 'test-network-custom-graphics-mapping'
        const network: Network = NetworkFn.createNetwork(networkId)
        const nodeTable = createTable(`${networkId}-nodes`)
        const edgeTable = createTable(`${networkId}-edges`)
        let visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
        const networkView: NetworkView = createViewModel(network)
        const networkAttributes: NetworkAttributes = {
          id: networkId,
          attributes: {},
        }

        // Set a mapping for nodeImageChart1
        const mapping: PassthroughMappingFunction = {
          type: MappingFunctionType.Passthrough,
          attribute: 'chartType',
          visualPropertyType: VisualPropertyValueTypeName.CustomGraphic,
          defaultValue: {
            type: 'none',
            name: 'none',
            properties: {},
          },
        }

        visualStyle = setMapping(visualStyle, 'nodeImageChart1', mapping)

        const cyNetwork: CyNetwork = {
          network,
          nodeTable,
          edgeTable,
          visualStyle,
          networkViews: [networkView],
          networkAttributes,
          undoRedoStack: {
            undoStack: [],
            redoStack: [],
          },
        }

        const cx2 = exportCyNetworkToCx2(cyNetwork)

        // Check visual properties mappings
        const visualPropertiesAspect = cx2.find((aspect: any) =>
          Object.prototype.hasOwnProperty.call(aspect, 'visualProperties'),
        )
        expect(visualPropertiesAspect).toBeDefined()
        if (visualPropertiesAspect) {
          const nodeMappings =
            visualPropertiesAspect.visualProperties[0].nodeMapping
          // Custom graphics with mapping should be in mappings
          expect(nodeMappings).toHaveProperty('NODE_CUSTOMGRAPHICS_1')
          // Size and position are exported as defaults (stringified for
          // Cytoscape Desktop compatibility), not as mappings
          expect(nodeMappings).not.toHaveProperty('NODE_CUSTOMGRAPHICS_SIZE_1')
          expect(nodeMappings).not.toHaveProperty(
            'NODE_CUSTOMGRAPHICS_POSITION_1',
          )
          const nodeDefaults =
            visualPropertiesAspect.visualProperties[0].default.node
          // The None default of a slot in use is Desktop's null graphic
          expect(nodeDefaults.NODE_CUSTOMGRAPHICS_1).toEqual({
            type: 'image',
            name: 'org.cytoscape.cg.model.NullCustomGraphics',
            properties: { id: 0, url: '[ Remove Graphics ]', tag: '' },
          })
          expect(nodeDefaults).toHaveProperty('NODE_CUSTOMGRAPHICS_SIZE_1')
          expect(nodeDefaults).toHaveProperty('NODE_CUSTOMGRAPHICS_POSITION_1')
          // Desktop casts the size to a Double, so it must carry a decimal point
          expect(nodeDefaults.NODE_CUSTOMGRAPHICS_SIZE_1).toMatch(/^\d+\.\d$/)
          expect(nodeDefaults.NODE_CUSTOMGRAPHICS_POSITION_1).toEqual(
            expect.objectContaining({
              ENTITY_ANCHOR: expect.any(String),
              GRAPHICS_ANCHOR: expect.any(String),
            }),
          )
        }
      })

      it('should include custom graphics with bypasses in bypasses', () => {
        const networkId = 'test-network-custom-graphics-bypass'
        const network = NetworkFn.createNetworkFromLists(
          networkId,
          [{ id: '1' }, { id: '2' }],
          [],
        )
        const nodeTable = createTable(`${networkId}-nodes`)
        const edgeTable = createTable(`${networkId}-edges`)
        let visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
        const networkView: NetworkView = createViewModel(network)
        const networkAttributes: NetworkAttributes = {
          id: networkId,
          attributes: {},
        }

        // Set a bypass for nodeImageChart1
        const pieChart: CustomGraphicsType = {
          type: 'chart',
          name: 'org.cytoscape.PieChart',
          properties: {
            cy_range: [0, 100],
            cy_colorScheme: 'test',
            cy_startAngle: 0,
            cy_colors: ['#FF0000'],
            cy_dataColumns: ['col1'],
          },
        }

        visualStyle = setBypass(visualStyle, 'nodeImageChart1', ['1'], pieChart)

        const cyNetwork: CyNetwork = {
          network,
          nodeTable,
          edgeTable,
          visualStyle,
          networkViews: [networkView],
          networkAttributes,
          undoRedoStack: {
            undoStack: [],
            redoStack: [],
          },
        }

        const cx2 = exportCyNetworkToCx2(cyNetwork)

        // Check node bypasses
        const nodeBypassesAspect = cx2.find((aspect: any) =>
          Object.prototype.hasOwnProperty.call(aspect, 'nodeBypasses'),
        )
        expect(nodeBypassesAspect).toBeDefined()
        if (nodeBypassesAspect) {
          expect(nodeBypassesAspect.nodeBypasses.length).toBeGreaterThan(0)
          const node1Bypass = nodeBypassesAspect.nodeBypasses.find(
            (b: any) => b.id === 1,
          )
          expect(node1Bypass).toBeDefined()
          if (node1Bypass) {
            // Custom graphics with bypass should be in bypasses
            expect(node1Bypass.v).toHaveProperty('NODE_CUSTOMGRAPHICS_1')
            // The node has no Size or Position bypass, so none is written
            expect(node1Bypass.v).not.toHaveProperty(
              'NODE_CUSTOMGRAPHICS_SIZE_1',
            )
            expect(node1Bypass.v).not.toHaveProperty(
              'NODE_CUSTOMGRAPHICS_POSITION_1',
            )
          }
        }
        const visualPropertiesAspect = cx2.find((aspect: any) =>
          Object.prototype.hasOwnProperty.call(aspect, 'visualProperties'),
        )
        // The slot's Size and Position are written as defaults instead
        expect(
          visualPropertiesAspect.visualProperties[0].default.node,
        ).toHaveProperty('NODE_CUSTOMGRAPHICS_SIZE_1')
        expect(
          visualPropertiesAspect.visualProperties[0].default.node,
        ).toHaveProperty('NODE_CUSTOMGRAPHICS_POSITION_1')
        // The None default of a slot in use is Desktop's null graphic
        expect(
          visualPropertiesAspect.visualProperties[0].default.node
            .NODE_CUSTOMGRAPHICS_1,
        ).toMatchObject({ name: 'org.cytoscape.cg.model.NullCustomGraphics' })
      })

      it('should exclude custom graphics without defaults, mappings, or bypasses', () => {
        const networkId = 'test-network-custom-graphics-exclude'
        const network: Network = NetworkFn.createNetwork(networkId)
        const nodeTable = createTable(`${networkId}-nodes`)
        const edgeTable = createTable(`${networkId}-edges`)
        const visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
        const networkView: NetworkView = createViewModel(network)
        const networkAttributes: NetworkAttributes = {
          id: networkId,
          attributes: {},
        }

        // Visual style has default custom graphics (DEFAULT_CUSTOM_GRAPHICS)
        // which should be excluded from export

        const cyNetwork: CyNetwork = {
          network,
          nodeTable,
          edgeTable,
          visualStyle,
          networkViews: [networkView],
          networkAttributes,
          undoRedoStack: {
            undoStack: [],
            redoStack: [],
          },
        }

        const cx2 = exportCyNetworkToCx2(cyNetwork)

        // Check visual properties defaults
        const visualPropertiesAspect = cx2.find((aspect: any) =>
          Object.prototype.hasOwnProperty.call(aspect, 'visualProperties'),
        )
        expect(visualPropertiesAspect).toBeDefined()
        if (visualPropertiesAspect) {
          const nodeDefaults =
            visualPropertiesAspect.visualProperties[0].default.node
          // Custom graphics with only DEFAULT_CUSTOM_GRAPHICS should not be exported
          expect(nodeDefaults).not.toHaveProperty('NODE_CUSTOMGRAPHICS_1')
          expect(nodeDefaults).not.toHaveProperty('NODE_CUSTOMGRAPHICS_SIZE_1')
          expect(nodeDefaults).not.toHaveProperty(
            'NODE_CUSTOMGRAPHICS_POSITION_1',
          )
        }
      })

      it('should handle multiple custom graphics slots correctly', () => {
        const networkId = 'test-network-custom-graphics-multiple'
        const network: Network = NetworkFn.createNetwork(networkId)
        const nodeTable = createTable(`${networkId}-nodes`)
        const edgeTable = createTable(`${networkId}-edges`)
        let visualStyle: VisualStyle = VisualStyleFn.createVisualStyle()
        const networkView: NetworkView = createViewModel(network)
        const networkAttributes: NetworkAttributes = {
          id: networkId,
          attributes: {},
        }

        // Set pie chart for slot 1 (should be included)
        const pieChart: CustomGraphicsType = {
          type: 'chart',
          name: 'org.cytoscape.PieChart',
          properties: {
            cy_range: [0, 100],
            cy_colorScheme: 'test',
            cy_startAngle: 0,
            cy_colors: ['#FF0000'],
            cy_dataColumns: ['col1'],
          },
        }
        visualStyle = setDefault(visualStyle, 'nodeImageChart1', pieChart)

        // Slot 2 has DEFAULT_CUSTOM_GRAPHICS (should be excluded)
        // Slot 3 has no mapping/bypass (should be excluded)

        const cyNetwork: CyNetwork = {
          network,
          nodeTable,
          edgeTable,
          visualStyle,
          networkViews: [networkView],
          networkAttributes,
          undoRedoStack: {
            undoStack: [],
            redoStack: [],
          },
        }

        const cx2 = exportCyNetworkToCx2(cyNetwork)

        // Check visual properties defaults
        const visualPropertiesAspect = cx2.find((aspect: any) =>
          Object.prototype.hasOwnProperty.call(aspect, 'visualProperties'),
        )
        expect(visualPropertiesAspect).toBeDefined()
        if (visualPropertiesAspect) {
          const nodeDefaults =
            visualPropertiesAspect.visualProperties[0].default.node
          // Only slot 1 should be included
          expect(nodeDefaults).toHaveProperty('NODE_CUSTOMGRAPHICS_1')
          expect(nodeDefaults).toHaveProperty('NODE_CUSTOMGRAPHICS_SIZE_1')
          expect(nodeDefaults).toHaveProperty('NODE_CUSTOMGRAPHICS_POSITION_1')
          // Slot 2 should not be included (DEFAULT_CUSTOM_GRAPHICS)
          expect(nodeDefaults).not.toHaveProperty('NODE_CUSTOMGRAPHICS_2')
        }
      })
    })
  })
})
