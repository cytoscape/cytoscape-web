// @vitest-environment node
import { describe, expect, it } from 'vitest'

import NetworkFn, { Network } from '../../../../models/NetworkModel'
import type { Table } from '../../../../models/TableModel'
import { SubsystemTag } from '../../model/HcxMetaTag'
import { D3TreeNode } from './D3TreeNode'
import { cyNetDag2tree2, findRoot, getMembers } from './DataBuilderUtil'

const tableWith = (rows: Record<string, Record<string, unknown>>): Table =>
  ({ rows: new Map(Object.entries(rows)) }) as unknown as Table

/** A network from node ids and `[source, target]` pairs. */
const networkOf = (
  nodeIds: string[],
  edges: Array<[string, string]>,
): Network =>
  NetworkFn.createNetworkFromLists(
    'hierarchy',
    nodeIds.map((id) => ({ id })),
    edges.map(([s, t], i) => ({ id: `e${i}`, s, t })),
  )

describe('getMembers', () => {
  it('returns the members column when present', () => {
    const table = tableWith({
      n1: {
        [SubsystemTag.members]: ['a', 'b'],
        [SubsystemTag.memberNames]: ['Gene A', 'Gene B'],
      },
    })

    expect(getMembers('n1', table)).toEqual(['a', 'b'])
  })

  it('falls back to memberNames when members is absent', () => {
    const table = tableWith({
      n1: { [SubsystemTag.memberNames]: ['Gene A'] },
    })

    expect(getMembers('n1', table)).toEqual(['Gene A'])
  })

  it('throws for a missing row', () => {
    expect(() => getMembers('ghost', tableWith({}))).toThrow(
      'Row ghost not found',
    )
  })

  it('throws when the row has neither members nor memberNames', () => {
    const table = tableWith({ n1: { name: 'Node 1' } })

    expect(() => getMembers('n1', table)).toThrow('Member list not found')
  })
})

describe('findRoot', () => {
  it('returns the single root of a tree / DAG', () => {
    // A diamond: two paths from root reach d.
    const network = networkOf(
      ['root', 'b', 'c', 'd'],
      [
        ['root', 'b'],
        ['root', 'c'],
        ['b', 'd'],
        ['c', 'd'],
      ],
    )

    expect(findRoot(network)).toBe('root')
  })

  // Issue #630: a hierarchy carrying non parent-child edges can end up with
  // zero or several roots. Throwing here rejected the createTreeLayout promise
  // and left a blank Cell View tab, so findRoot must degrade instead.
  it('returns undefined instead of throwing when there is no root', () => {
    const network = networkOf(
      ['a', 'b'],
      [
        ['a', 'b'],
        ['b', 'a'],
      ],
    )

    expect(() => findRoot(network)).not.toThrow()
    expect(findRoot(network)).toBeUndefined()
  })

  it('returns undefined instead of throwing for a forest with several roots', () => {
    const network = networkOf(
      ['r1', 'r2', 'c'],
      [
        ['r1', 'c'],
        ['r2', 'c'],
      ],
    )

    expect(() => findRoot(network)).not.toThrow()
    expect(findRoot(network)).toBeUndefined()
  })
})

describe('cyNetDag2tree2', () => {
  // Cell (members DR1, TAF11, ACTB) contains Nucleus (members DR1, TAF11)
  const network = networkOf(['cell', 'nucleus'], [['cell', 'nucleus']])
  const table = tableWith({
    cell: {
      name: 'Cell',
      [SubsystemTag.memberNames]: ['DR1', 'TAF11', 'ACTB'],
    },
    nucleus: { name: 'Nucleus', [SubsystemTag.memberNames]: ['DR1', 'TAF11'] },
  })

  const build = (): D3TreeNode[] => {
    const elements: D3TreeNode[] = []
    cyNetDag2tree2(
      network,
      'cell',
      null,
      table,
      {},
      elements,
      new Set(),
      new Map(),
    )
    return elements
  }

  // #930: the Cell View tells protein rings from subsystems by this flag
  it('marks the rings generated for members, and only those, as members', () => {
    const elements = build()
    const memberRings = elements
      .filter((e) => e.isMember === true)
      .map((e) => `${e.id} (${e.name}, ${e.originalId})`)
      .sort()

    expect(memberRings).toEqual([
      'cell-ACTB (ACTB, ACTB)',
      'nucleus-DR1 (DR1, DR1)',
      'nucleus-TAF11 (TAF11, TAF11)',
    ])
    expect(
      elements.filter((e) => e.isMember !== true).map((e) => e.id),
    ).toEqual(['cell', 'nucleus'])
  })
})

describe('cyNetDag2tree2 with numeric HCX::members', () => {
  // Leaf subsystem whose members are interaction-network node ids
  const network = networkOf(['complex'], [])
  const table = tableWith({
    complex: { name: 'Complex', [SubsystemTag.members]: [0, 189] },
  })

  const ringNames = (names: Map<string, string>): string[] => {
    const elements: D3TreeNode[] = []
    cyNetDag2tree2(
      network,
      'complex',
      null,
      table,
      {},
      elements,
      new Set(),
      names,
    )
    return elements.filter((e) => e.isMember === true).map((e) => e.name)
  }

  // #933: the lookup returns names keyed by id; the rings show them
  it('labels each ring with the name looked up for its id', () => {
    expect(
      ringNames(
        new Map([
          ['0', 'ACTB'],
          ['189', 'SMARCD2'],
        ]),
      ),
    ).toEqual(['ACTB', 'SMARCD2'])
  })

  it('falls back to the id when no name was found', () => {
    expect(ringNames(new Map([['189', 'SMARCD2']]))).toEqual(['0', 'SMARCD2'])
  })

  it('finds the name of a zero-padded id, and keeps the id as written otherwise', () => {
    const padded = tableWith({
      complex: {
        name: 'Complex',
        [SubsystemTag.members]: ['0189', '007', '00'],
      },
    })
    const elements: D3TreeNode[] = []
    cyNetDag2tree2(
      network,
      'complex',
      null,
      padded,
      {},
      elements,
      new Set(),
      new Map([
        ['189', 'SMARCD2'],
        ['0', 'ACTB'],
      ]),
    )

    expect(
      elements.filter((e) => e.isMember === true).map((e) => e.name),
    ).toEqual(['SMARCD2', '007', 'ACTB'])
  })

  // A member listed on the parent but on no child gets its ring on the parent
  describe('on a parent subsystem', () => {
    const parentNet = networkOf(['parent', 'child'], [['parent', 'child']])
    const parentTable = tableWith({
      parent: { name: 'Parent', [SubsystemTag.members]: [1, 2] },
      child: { name: 'Child', [SubsystemTag.members]: [1] },
    })

    const parentRingName = (names: Map<string, string>): string | undefined => {
      const elements: D3TreeNode[] = []
      cyNetDag2tree2(
        parentNet,
        'parent',
        null,
        parentTable,
        {},
        elements,
        new Set(),
        names,
      )
      return elements.find((e) => e.id === 'parent-2')?.name
    }

    it('labels the ring with the name looked up for its id', () => {
      expect(parentRingName(new Map([['2', 'TAF11']]))).toBe('TAF11')
    })

    it('falls back to the id when no name was found', () => {
      expect(parentRingName(new Map())).toBe('2')
    })
  })
})
