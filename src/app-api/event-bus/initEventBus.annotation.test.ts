// src/app-api/event-bus/initEventBus.annotation.test.ts
// annotation:changed against the REAL AnnotationStore and NetworkSummaryStore.
import { act } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAnnotationStore } from '../../data/hooks/stores/AnnotationStore'
import { useNetworkSummaryStore } from '../../data/hooks/stores/NetworkSummaryStore'
import {
  arrow,
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from '../../models/AnnotationModel/impl/testFixtures'
import { createNetworkSummary } from '../../models/NetworkSummaryModel/impl/networkSummaryImpl'
import { ValueTypeName } from '../../models/TableModel/ValueTypeName'
import { initEventBus } from './initEventBus'

vi.mock('../../data/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../data/db')>()),
  putNetworkSummaryToDb: vi.fn().mockResolvedValue(undefined),
}))

const NET = 'net-1'

const setSummary = (value: string[]): void => {
  act(() => {
    useNetworkSummaryStore.getState().add(
      NET,
      createNetworkSummary({
        networkId: NET,
        name: 'n',
        nodeCount: 0,
        edgeCount: 0,
        properties: [
          {
            predicateString: '__Annotations',
            value,
            dataType: ValueTypeName.ListString,
            subNetworkId: null,
          },
        ],
      }),
    )
  })
}

let dispatchSpy: import('vitest').MockInstance

const changed = (): unknown[] =>
  (dispatchSpy.mock.calls as Array<[Event]>)
    .map(([e]) => e)
    .filter((e) => e.type === 'annotation:changed')
    .map((e) => (e as CustomEvent).detail)

describe('annotation:changed', () => {
  beforeAll(() => {
    initEventBus()
  })

  beforeEach(() => {
    act(() => {
      useNetworkSummaryStore.getState().deleteAll()
      useAnnotationStore.getState().remove(NET)
    })
    setSummary([shape(), arrow()])
    dispatchSpy?.mockRestore()
    dispatchSpy = vi.spyOn(window, 'dispatchEvent')
  })

  it('does not fire when a list is first read', () => {
    useAnnotationStore.getState().get(NET)
    expect(changed()).toEqual([])
  })

  it('reports an add', () => {
    const result = useAnnotationStore.getState().add(NET, {
      uuid: UUID_C,
      type: 'Shape',
      canvas: 'background',
      fields: {
        name: 'C',
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        shapeType: 'ELLIPSE',
      },
    })
    expect(result.ok).toBe(true)
    expect(changed()).toEqual([
      { networkId: NET, addedIds: [UUID_C], updatedIds: [], removedIds: [] },
    ])
  })

  it('reports an update', () => {
    useAnnotationStore.getState().get(NET)
    useAnnotationStore
      .getState()
      .update(NET, UUID_A, { fields: { name: 'Renamed' } })
    expect(changed()).toEqual([
      { networkId: NET, addedIds: [], updatedIds: [UUID_A], removedIds: [] },
    ])
  })

  it('reports a cascading delete', () => {
    useAnnotationStore.getState().delete(NET, UUID_A)
    expect(changed()).toEqual([
      {
        networkId: NET,
        addedIds: [],
        updatedIds: [],
        removedIds: [UUID_A, UUID_B],
      },
    ])
  })

  it('reports a list read again after the summary changed elsewhere', () => {
    useAnnotationStore.getState().get(NET)
    setSummary([shape({ name: 'Other' })])
    useAnnotationStore.getState().get(NET)
    expect(changed()).toEqual([
      {
        networkId: NET,
        addedIds: [],
        updatedIds: [UUID_A],
        removedIds: [UUID_B],
      },
    ])
  })

  it('reports no update for duplicate uuids an add leaves alone', () => {
    setSummary([shape(), shape({ name: 'Twin' })])
    useAnnotationStore.getState().get(NET)
    useAnnotationStore.getState().add(NET, {
      uuid: UUID_C,
      type: 'Shape',
      canvas: 'background',
      fields: {
        name: 'C',
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        shapeType: 'ELLIPSE',
      },
    })
    expect(changed()).toEqual([
      { networkId: NET, addedIds: [UUID_C], updatedIds: [], removedIds: [] },
    ])
  })

  it('compares uuids without case', () => {
    useAnnotationStore.getState().get(NET)
    setSummary([shape({ uuid: UUID_A.toUpperCase() }), arrow()])
    useAnnotationStore.getState().get(NET)
    expect(changed()).toEqual([
      {
        networkId: NET,
        addedIds: [],
        updatedIds: [UUID_A.toUpperCase()],
        removedIds: [],
      },
    ])
  })

  it('does not fire when a rejected write changes nothing', () => {
    useAnnotationStore.getState().get(NET)
    useAnnotationStore
      .getState()
      .update(NET, UUID_A, { fields: { name: 'a|b' } })
    useAnnotationStore.getState().remove(NET)
    expect(changed()).toEqual([])
  })
})
