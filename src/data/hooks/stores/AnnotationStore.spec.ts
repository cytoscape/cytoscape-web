import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  arrow,
  shape,
  UUID_A,
  UUID_B,
} from '../../../models/AnnotationModel/impl/testFixtures'
import { createNetworkSummary } from '../../../models/NetworkSummaryModel/impl/networkSummaryImpl'
import { ValueTypeName } from '../../../models/TableModel/ValueTypeName'
import type { NetworkView } from '../../../models/ViewModel'
import { getDefaultVisualStyle } from '../../../models/VisualStyleModel/impl/defaultVisualStyle'
import { useAnnotationStore } from './AnnotationStore'
import { useNetworkSummaryStore } from './NetworkSummaryStore'
import { useViewModelStore } from './ViewModelStore'
import { useVisualStyleStore } from './VisualStyleStore'
import { useWorkspaceStore } from './WorkspaceStore'

vi.mock('../../db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../db')>()),
  putNetworkSummaryToDb: vi.fn().mockResolvedValue(undefined),
  putNetworkViewsToDb: vi.fn().mockResolvedValue(undefined),
  deleteNetworkViewsFromDb: vi.fn().mockResolvedValue(undefined),
  clearNetworkViewsFromDb: vi.fn().mockResolvedValue(undefined),
}))

const NET = 'net-1'

const addSummary = (
  value?: unknown,
  dataType: ValueTypeName = ValueTypeName.ListString,
) => {
  const properties =
    value === undefined
      ? []
      : [
          {
            predicateString: '__Annotations',
            value: value as string[],
            dataType,
            subNetworkId: null,
          },
        ]
  act(() => {
    useNetworkSummaryStore.getState().add(
      NET,
      createNetworkSummary({
        networkId: NET,
        name: 'n',
        nodeCount: 0,
        edgeCount: 0,
        properties,
      }),
    )
  })
}

const summaryAnnotations = (): unknown =>
  useNetworkSummaryStore
    .getState()
    .summaries[
      NET
    ].properties.find((p) => p.predicateString === '__Annotations')?.value

const shapeInput = {
  type: 'Shape' as const,
  canvas: 'foreground' as const,
  fields: { name: 'B', x: 0, y: 0, width: 1, height: 1, shapeType: 'ELLIPSE' },
}

describe('AnnotationStore', () => {
  beforeEach(() => {
    act(() => {
      useNetworkSummaryStore.getState().deleteAll()
      useViewModelStore.getState().deleteAll()
      useVisualStyleStore.getState().deleteAll()
      useAnnotationStore.getState().remove(NET)
      useWorkspaceStore.getState().deleteAllNetworkModifiedStatuses()
    })
  })

  describe('propertiesOpen', () => {
    const open = (): boolean => useAnnotationStore.getState().propertiesOpen
    const select = (uuids: string[]): void =>
      act(() => {
        useAnnotationStore.getState().setSelected(NET, uuids)
      })
    const openOn = (uuids: string[]): void => {
      select(uuids)
      act(() => {
        useAnnotationStore.getState().setPropertiesOpen(true)
      })
    }

    it('closes when the selection clears, so the next single selection does not reopen it', () => {
      openOn([UUID_A])
      select([])
      expect(open()).toBe(false)
      select([UUID_B])
      expect(open()).toBe(false)
    })

    it('closes when the selection grows past one annotation', () => {
      openOn([UUID_A])
      select([UUID_A, UUID_B])
      expect(open()).toBe(false)
      select([UUID_A])
      expect(open()).toBe(false)
    })

    it('closes on a clear even when nothing was selected', () => {
      act(() => {
        useAnnotationStore.getState().setPropertiesOpen(true)
      })
      select([])
      expect(open()).toBe(false)
    })

    it('stays open while the selection moves to another single annotation', () => {
      openOn([UUID_A])
      select([UUID_B])
      expect(open()).toBe(true)
    })
  })

  it('reads annotations from the network summary', () => {
    addSummary([shape(), arrow()])
    const list = useAnnotationStore.getState().get(NET)
    expect(list.map((a) => a.uuid)).toEqual([UUID_A, UUID_B])
  })

  it('writes __Annotations back on change and marks the network modified', () => {
    addSummary([shape()])
    let uuid: string | undefined
    act(() => {
      uuid = useAnnotationStore.getState().add(NET, shapeInput).value
    })
    const value = summaryAnnotations() as string[]
    expect(value).toHaveLength(2)
    expect(value[0]).toContain('|z=1')
    expect(value[1]).toContain(`uuid=${uuid}`)
    expect(useWorkspaceStore.getState().workspace.networkModified[NET]).toBe(
      true,
    )
    // The list is not read again: the summary holds what the store wrote.
    expect(useAnnotationStore.getState().get(NET)).toBe(
      useAnnotationStore.getState().annotations[NET],
    )
  })

  it('writes nothing when a change leaves the list as it was', () => {
    addSummary()
    act(() => {
      useAnnotationStore.getState().addMany(NET, [])
      useAnnotationStore.getState().updateMany(NET, [])
      useAnnotationStore.getState().deleteMany(NET, [])
    })
    expect(summaryAnnotations()).toBeUndefined()
    expect(
      useWorkspaceStore.getState().workspace.networkModified[NET],
    ).toBeUndefined()

    act(() => {
      useNetworkSummaryStore.getState().deleteAll()
      useAnnotationStore.getState().remove(NET)
    })
    addSummary([shape({ z: '0' })])
    const before = useNetworkSummaryStore.getState().summaries[NET]
    act(() => {
      const store = useAnnotationStore.getState()
      expect(store.moveForward(NET, UUID_A).ok).toBe(true)
      expect(store.moveBackward(NET, UUID_A).ok).toBe(true)
      expect(store.reorder(NET, UUID_A, 0).ok).toBe(true)
      expect(store.update(NET, UUID_A, {}).ok).toBe(true)
    })
    expect(useNetworkSummaryStore.getState().summaries[NET]).toBe(before)
    expect(
      useWorkspaceStore.getState().workspace.networkModified[NET],
    ).toBeUndefined()
  })

  it('declares __Annotations on the first add (AW5)', () => {
    addSummary()
    act(() => {
      useAnnotationStore.getState().add(NET, shapeInput)
    })
    const property = useNetworkSummaryStore
      .getState()
      .summaries[
        NET
      ].properties.find((p) => p.predicateString === '__Annotations')
    expect(property?.dataType).toBe(ValueTypeName.ListString)
    expect(property?.value).toHaveLength(1)
  })

  it('rejects a change when __Annotations is declared another type (AW5)', () => {
    addSummary(['x'], ValueTypeName.ListInteger)
    const result = useAnnotationStore.getState().add(NET, shapeInput)
    expect(result.ok).toBe(false)
    expect(result.diagnostics[0].code).toBe('MALFORMED_ATTRIBUTE_DECLARATION')
    expect(summaryAnnotations()).toEqual(['x'])
  })

  it('writes a string-typed (undeclared on import) __Annotations back as list_of_string', () => {
    addSummary([shape()], ValueTypeName.String)
    const result = useAnnotationStore.getState().add(NET, shapeInput)
    expect(result.ok).toBe(true)
    const property = useNetworkSummaryStore
      .getState()
      .summaries[
        NET
      ].properties.find((p) => p.predicateString === '__Annotations')
    expect(property?.dataType).toBe(ValueTypeName.ListString)
    expect(property?.value).toHaveLength(2)
  })

  it('leaves the summary and the flag alone on a rejected change', () => {
    addSummary([shape()])
    const before = summaryAnnotations()
    const result = useAnnotationStore.getState().delete(NET, UUID_B)
    expect(result.ok).toBe(false)
    expect(summaryAnnotations()).toBe(before)
    expect(
      useWorkspaceStore.getState().workspace.networkModified[NET],
    ).toBeUndefined()
  })

  it('reads the list again when the summary changes elsewhere', () => {
    addSummary([shape()])
    expect(useAnnotationStore.getState().get(NET)).toHaveLength(1)
    addSummary([shape(), arrow()])
    expect(useAnnotationStore.getState().get(NET)).toHaveLength(2)
  })

  it('runs CRUD, z-order and canvas moves through the summary (AR, AW, AO)', () => {
    addSummary([shape(), arrow()])
    const store = useAnnotationStore.getState()
    act(() => {
      expect(store.update(NET, UUID_A, { fields: { x: 5 } }).ok).toBe(true)
      expect(store.moveToBack(NET, UUID_B).ok).toBe(true)
      expect(store.moveToCanvas(NET, UUID_A, 'background').ok).toBe(true)
    })
    const strings = summaryAnnotations() as string[]
    expect(strings[0]).toContain('canvas=background')
    expect(strings[0]).toContain('|x=5|')
    act(() => {
      expect(store.delete(NET, UUID_A).value).toEqual({ cascaded: [UUID_B] })
    })
    expect(summaryAnnotations()).toEqual([])
  })

  it('holds annotations for a network with no summary', () => {
    act(() => {
      useAnnotationStore.getState().load(NET, [shape()])
    })
    expect(useAnnotationStore.getState().get(NET)).toHaveLength(1)
    act(() => {
      expect(useAnnotationStore.getState().add(NET, shapeInput).ok).toBe(true)
    })
    expect(useAnnotationStore.getState().get(NET)).toHaveLength(2)
  })

  it('keeps an add to a network with no summary and no load', () => {
    act(() => {
      expect(useAnnotationStore.getState().add(NET, shapeInput).ok).toBe(true)
    })
    expect(useAnnotationStore.getState().get(NET)).toHaveLength(1)
  })

  it('reads the summary once one appears for a held network', () => {
    act(() => {
      expect(useAnnotationStore.getState().add(NET, shapeInput).ok).toBe(true)
    })
    expect(useAnnotationStore.getState().get(NET)).toHaveLength(1)
    addSummary()
    expect(useAnnotationStore.getState().get(NET)).toEqual([])
    expect(useAnnotationStore.getState().detached[NET]).toBeUndefined()
  })

  describe('arrow targetNode retargeting on node move', () => {
    const addView = (
      nodes: Record<string, { x: number; y: number; w?: number; h?: number }>,
    ): void => {
      const nodeViews: NetworkView['nodeViews'] = {}
      for (const [id, n] of Object.entries(nodes)) {
        const values = new Map()
        if (n.w !== undefined) values.set('nodeWidth', n.w)
        if (n.h !== undefined) values.set('nodeHeight', n.h)
        nodeViews[id] = { id, x: n.x, y: n.y, values }
      }
      act(() => {
        useViewModelStore.getState().add(NET, {
          id: NET,
          type: 'nodeLink',
          viewId: `${NET}-nodeLink-1`,
          nodeViews,
          edgeViews: {},
          selectedNodes: [],
          selectedEdges: [],
          values: new Map(),
        })
      })
    }

    const nodeArrow = (xy: string) =>
      arrow({ targetPoint: undefined, targetNode: xy })

    it('rewrites targetNode in __Annotations on updateNodePositions and resolves to the same node on reload', () => {
      addSummary([shape(), nodeArrow('10,20')])
      addView({ n1: { x: 10, y: 20, w: 40, h: 40 }, n2: { x: 200, y: 200 } })

      act(() => {
        useViewModelStore
          .getState()
          .updateNodePositions(NET, new Map([['n1', [150, 260]]]))
      })

      const strings = summaryAnnotations() as string[]
      expect(strings[1]).toContain('targetNode=150,260')
      expect(
        useAnnotationStore.getState().get(NET)[1].fields['targetNode'],
      ).toBe('150,260')

      // A fresh store reading that summary resolves the arrow back to n1.
      act(() => {
        useAnnotationStore.getState().remove(NET)
      })
      act(() => {
        useViewModelStore
          .getState()
          .updateNodePositions(NET, new Map([['n1', [300, 400]]]))
      })
      const afterReload = summaryAnnotations() as string[]
      expect(afterReload[1]).toContain('targetNode=300,400')
    })

    it('rewrites targetNode on setNodePosition', () => {
      addSummary([shape(), nodeArrow('10,20')])
      addView({ n1: { x: 10, y: 20, w: 40, h: 40 } })

      act(() => {
        useViewModelStore.getState().setNodePosition(NET, 'n1', [75, -25])
      })

      const strings = summaryAnnotations() as string[]
      expect(strings[1]).toContain('targetNode=75,-25')
    })

    it('does not write __Annotations when no arrow node moved', () => {
      addSummary([shape(), nodeArrow('10,20')])
      addView({ n1: { x: 10, y: 20, w: 40, h: 40 }, n2: { x: 200, y: 200 } })
      const beforeSummary = useNetworkSummaryStore.getState().summaries[NET]

      act(() => {
        useViewModelStore
          .getState()
          .updateNodePositions(NET, new Map([['n2', [500, 500]]]))
      })

      expect(useNetworkSummaryStore.getState().summaries[NET]).toBe(
        beforeSummary,
      )
      expect(
        useWorkspaceStore.getState().workspace.networkModified[NET],
      ).toBeUndefined()
    })

    it('handles a network with no summary (HCX subnetwork) without throwing', () => {
      act(() => {
        useAnnotationStore.getState().load(NET, [shape(), nodeArrow('10,20')])
      })
      addView({ n1: { x: 10, y: 20, w: 40, h: 40 } })

      act(() => {
        useViewModelStore
          .getState()
          .updateNodePositions(NET, new Map([['n1', [90, 110]]]))
      })

      expect(
        useAnnotationStore.getState().get(NET)[1].fields['targetNode'],
      ).toBe('90,110')
    })

    it('finds an off-centre arrow by the visual style node size when the view has no values (reload from IndexedDB)', () => {
      // serializeNetworkView stores empty per-node values, so a view read back
      // from IndexedDB has no nodeWidth/nodeHeight until the network renders.
      act(() => {
        useVisualStyleStore.getState().bindNetworkStyle(NET, {
          visualStyle: getDefaultVisualStyle(),
          fromCx2: false,
        })
      })
      addSummary([shape(), nodeArrow('110,105')])
      addView({ n1: { x: 100, y: 100 } })

      act(() => {
        useViewModelStore.getState().setNodePosition(NET, 'n1', [200, 200])
      })

      // (110,105) is inside the default 75x35 box at (100,100), so the arrow
      // resolves to n1 and moves to its new centre.
      expect(
        useAnnotationStore.getState().get(NET)[1].fields['targetNode'],
      ).toBe('200,200')
    })
  })
})
