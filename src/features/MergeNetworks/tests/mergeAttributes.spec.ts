// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { Network } from '../../../models/NetworkModel'
import { Table, ValueType } from '../../../models/TableModel'
import { Column } from '../../../models/TableModel/Column'
import { NetworkRecord } from '../models/DataInterfaceForMerge'
import { intersectionMerge } from '../models/Impl/IntersectionMerge'
import { createMatchingTable } from '../models/Impl/MatchingTableImpl'
import { unionMerge } from '../models/Impl/UnionMerge'
import { MatchingTableRow } from '../models/MatchingTable'
import { mergeAttributes } from '../utils/attributesOperationsUtil'

describe('mergeAttributes', () => {
  it('keeps the existing list when the incoming list is empty', () => {
    expect(mergeAttributes({ alias: ['p53'] }, { alias: [] })).toEqual({
      alias: ['p53'],
    })
  })

  it('takes the incoming list when the existing list is empty', () => {
    expect(mergeAttributes({ alias: [] }, { alias: ['p53'] })).toEqual({
      alias: ['p53'],
    })
  })

  it('merges two lists without duplicates', () => {
    expect(
      mergeAttributes({ alias: ['p53', 'TP53'] }, { alias: ['TP53', 'LFS1'] }),
    ).toEqual({ alias: ['p53', 'TP53', 'LFS1'] })
  })

  it('still rejects lists whose items have different types', () => {
    expect(() => mergeAttributes({ alias: ['p53'] }, { alias: [1] })).toThrow(
      'Type mismatch for key alias: string vs number',
    )
  })
})

describe('merging a matched node whose list is empty in the second network', () => {
  const networkIds = ['net1', 'net2']

  const createRecord = (id: string, alias: ValueType): NetworkRecord => ({
    network: { id, nodes: [{ id: '0' }], edges: [] } as Network,
    nodeTable: {
      id,
      columns: [
        { name: 'name', type: 'string' },
        { name: 'alias', type: 'list_of_string' },
      ],
      rows: new Map([['0', { name: 'TP53', alias }]]),
    } as Table,
    edgeTable: { id, columns: [], rows: new Map() } as Table,
  })

  const createNodeMapping = () =>
    createMatchingTable([
      {
        id: 0,
        mergedNetwork: 'matchingAtt',
        type: 'string',
        hasConflicts: false,
        typeRecord: { net1: 'string', net2: 'string' },
        nameRecord: { net1: 'name', net2: 'name' },
      },
      {
        id: 1,
        mergedNetwork: 'name',
        type: 'string',
        hasConflicts: false,
        typeRecord: { net1: 'string', net2: 'string' },
        nameRecord: { net1: 'name', net2: 'name' },
      },
      {
        id: 2,
        mergedNetwork: 'alias',
        type: 'list_of_string',
        hasConflicts: false,
        typeRecord: { net1: 'list_of_string', net2: 'list_of_string' },
        nameRecord: { net1: 'alias', net2: 'alias' },
      },
    ] as MatchingTableRow[])

  const matchingAttribute = {
    net1: { name: 'name', type: 'string' } as Column,
    net2: { name: 'name', type: 'string' } as Column,
  }

  const networkRecords = {
    net1: createRecord('net1', ['p53']),
    net2: createRecord('net2', []),
  }

  it('union keeps the list from the first network', () => {
    const result = unionMerge(
      networkIds,
      'merged',
      networkRecords,
      createNodeMapping(),
      createMatchingTable([]),
      matchingAttribute,
    )
    expect(result.nodeTable.rows.get('0')?.alias).toEqual(['p53'])
  })

  it('intersection keeps the list from the first network', () => {
    const result = intersectionMerge(
      networkIds,
      'merged',
      networkRecords,
      createNodeMapping(),
      createMatchingTable([]),
      matchingAttribute,
    )
    expect(result.nodeTable.rows.get('0')?.alias).toEqual(['p53'])
  })
})
