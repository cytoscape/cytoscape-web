// src/app-api/core/exportApi.roundtrip.test.ts
// Drives the real stores: import a CX2 through networkApi, export it through
// exportApi, and import the export again.
import { describe, expect, it } from 'vitest'

import { useUiStateStore } from '../../data/hooks/stores/UiStateStore'
import { Cx2 } from '../../models/CxModel/Cx2'
import { exportApi } from './exportApi'
import { networkApi } from './networkApi'
import {
  getStyleDependencies,
  useVisualStyleStore,
} from '../../data/hooks/stores/VisualStyleStore'

const ANNOTATION =
  'canvas=foreground|type=org.cytoscape.view.presentation.annotations.ShapeAnnotation|uuid=5b0a3f0e-1111-4222-8333-444455556666|name=a|x=0|y=0|width=10|height=10|shapeType=ELLIPSE|z=0'

const cx2With = (
  networkAttributeDeclarations: Record<string, { d: string }>,
  networkAttributes: Record<string, unknown>,
  visualEditorProperties?: Record<string, unknown>,
): Cx2 =>
  [
    { CXVersion: '2.0', hasFragments: false },
    {
      metaData: [
        { name: 'attributeDeclarations', elementCount: 1 },
        { name: 'networkAttributes', elementCount: 1 },
        { name: 'nodes', elementCount: 2 },
        { name: 'edges', elementCount: 1 },
      ],
    },
    {
      attributeDeclarations: [
        {
          networkAttributes: networkAttributeDeclarations,
          nodes: { name: { d: 'string' } },
          edges: {},
        },
      ],
    },
    { networkAttributes: [networkAttributes] },
    {
      nodes: [
        { id: 1, x: 0, y: 0, v: { name: 'a' } },
        { id: 2, x: 10, y: 10, v: { name: 'b' } },
      ],
    },
    { edges: [{ id: 3, s: 1, t: 2 }] },
    ...(visualEditorProperties === undefined
      ? []
      : [
          // The options are the style's: a file with no style uses Minimal
          { visualProperties: [{ default: { node: {}, edge: {} } }] },
          { visualEditorProperties: [{ properties: visualEditorProperties }] },
        ]),
    { status: [{ success: true }] },
  ] as unknown as Cx2

const importCx2 = (cxData: Cx2): string => {
  const result = networkApi.createNetworkFromCx2({
    cxData,
    navigate: false,
    addToWorkspace: false,
  })
  if (!result.success) {
    throw new Error(result.error.message)
  }
  return result.data.networkId
}

const exportCx2 = (networkId: string): Cx2 => {
  const result = exportApi.exportToCx2(networkId)
  if (!result.success) {
    throw new Error(result.error.message)
  }
  return result.data
}

const aspect = (cx2: Cx2, name: string): any =>
  (cx2 as any[]).find((a) => Object.hasOwn(a, name))?.[name]

describe('exportToCx2 round trip', () => {
  it('exports the visualEditorProperties the network holds, and re-imports them', () => {
    const tableDisplayConfiguration = {
      nodeTable: {
        columnConfiguration: [{ attributeName: 'name', visible: true }],
      },
      edgeTable: { columnConfiguration: [] },
    }
    const networkId = importCx2(
      cx2With(
        { name: { d: 'string' } },
        { name: 'n' },
        {
          nodeSizeLocked: true,
          arrowColorMatchesEdge: true,
          nodeCustomGraphicsSizeSync: false,
          tableDisplayConfiguration,
        },
      ),
    )

    const exported = exportCx2(networkId)

    expect(aspect(exported, 'visualEditorProperties')[0].properties).toEqual({
      nodeSizeLocked: true,
      arrowColorMatchesEdge: true,
      nodeCustomGraphicsSizeSync: false,
      tableDisplayConfiguration,
    })

    const reimportedId = importCx2(exported)
    const { visualStyleOptions } = useUiStateStore.getState().ui
    expect(reimportedId).not.toBe(networkId)
    expect(visualStyleOptions[reimportedId].visualEditorProperties).toEqual(
      visualStyleOptions[networkId].visualEditorProperties,
    )
    expect(
      getStyleDependencies(useVisualStyleStore.getState(), reimportedId),
    ).toEqual({
      nodeSizeLocked: true,
      arrowColorMatchesEdge: true,
      nodeCustomGraphicsSizeSync: false,
    })
  })

  it('exports the file-import defaults for a network without stored options', () => {
    const networkId = importCx2(
      cx2With({ name: { d: 'string' } }, { name: 'n' }),
    )

    const properties = aspect(exportCx2(networkId), 'visualEditorProperties')[0]
      .properties

    expect(properties.nodeSizeLocked).toBe(false)
    expect(properties.arrowColorMatchesEdge).toBe(false)
    expect(properties.nodeCustomGraphicsSizeSync).toBe(true)
  })

  it('declares an undeclared __Annotations list as list_of_string', () => {
    const networkId = importCx2(
      cx2With(
        { name: { d: 'string' } },
        { name: 'n', __Annotations: [ANNOTATION] },
      ),
    )

    const exported = exportCx2(networkId)

    expect(
      aspect(exported, 'attributeDeclarations')[0].networkAttributes
        .__Annotations,
    ).toEqual({ d: 'list_of_string' })
    expect(aspect(exported, 'networkAttributes')[0].__Annotations).toEqual([
      ANNOTATION,
    ])

    const again = exportCx2(importCx2(exported))
    expect(
      aspect(again, 'attributeDeclarations')[0].networkAttributes.__Annotations,
    ).toEqual({ d: 'list_of_string' })
    expect(aspect(again, 'networkAttributes')[0].__Annotations).toEqual([
      ANNOTATION,
    ])
  })
})
