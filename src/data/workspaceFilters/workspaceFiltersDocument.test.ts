// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { DisplayMode } from '@/models/FilterModel/DisplayMode'
import {
  FilterPredicate,
  MatchType,
  WorkspaceFilter,
} from '@/models/FilterModel/FilterTree'
import {
  MAX_FILTER_CONDITIONS,
  MAX_FILTER_DEPTH,
} from '@/models/FilterModel/impl/cyFilterJson'
import {
  createColumnFilter,
  createCompositeFilter,
  createDegreeFilter,
  createTopologyFilter,
  createWorkspaceFilter,
} from '@/models/FilterModel/impl/filterTreeImpl'

import {
  buildWorkspaceFilters,
  parseWorkspaceFilters,
} from './workspaceFiltersDocument'

const hubs: WorkspaceFilter = {
  id: 'f1',
  name: 'Hubs',
  displayMode: DisplayMode.SHOW_HIDE,
  root: createCompositeFilter(MatchType.ANY, [
    {
      ...createColumnFilter(),
      columnName: 'score',
      predicate: FilterPredicate.BETWEEN,
      criterion: [1, 2.5],
    },
    createCompositeFilter(MatchType.ALL, [createDegreeFilter()]),
    { ...createTopologyFilter(), children: [createDegreeFilter()] },
  ]),
}
const empty = createWorkspaceFilter('f2', 'Default filter')

/** The document as NDEx returns it. */
const sent = (...filters: WorkspaceFilter[]): any =>
  JSON.parse(
    JSON.stringify(
      buildWorkspaceFilters(
        Object.fromEntries(filters.map((filter) => [filter.id, filter])),
      ),
    ),
  )

const row = (id: unknown, name: string, transformers: unknown[] = []) => ({
  id,
  displayMode: 'select',
  filter: {
    name,
    transformers: [
      {
        id: 'org.cytoscape.CompositeFilter',
        parameters: { type: 'ALL' },
        transformers,
      },
    ],
  },
})
const document = (...filters: unknown[]) => ({ version: 1, filters })
const namesOf = (value: unknown) =>
  parseWorkspaceFilters(value).map((filter) => filter.name)

describe('buildWorkspaceFilters', () => {
  it('refuses a list that could not be opened whole again', () => {
    const withConditions = (id: string, count: number): WorkspaceFilter => ({
      ...createWorkspaceFilter(id, id),
      root: createCompositeFilter(
        MatchType.ANY,
        Array.from({ length: count }, () => createDegreeFilter()),
      ),
    })
    // The group at the root of each filter counts too
    const half = MAX_FILTER_CONDITIONS / 2 - 1

    const most = [withConditions('a', half), withConditions('b', half)]
    expect(parseWorkspaceFilters(sent(...most))).toHaveLength(2)
    expect(() => sent(...most, empty)).toThrow(/10,000 conditions/)
  })

  it('writes each filter as a stored row, with its display mode', () => {
    expect(sent(hubs, empty)).toMatchObject({
      version: 1,
      filters: [
        { id: 'f1', displayMode: 'show_hide', filter: { name: 'Hubs' } },
        {
          id: 'f2',
          displayMode: 'select',
          filter: { name: 'Default filter' },
        },
      ],
    })
  })

  it('writes an empty list when there are no filters', () => {
    expect(buildWorkspaceFilters({})).toEqual({ version: 1, filters: [] })
  })
})

describe('parseWorkspaceFilters', () => {
  it('reads back what was saved', () => {
    expect(parseWorkspaceFilters(sent(hubs, empty))).toEqual([hubs, empty])
  })

  // A workspace saved before #1162 has none
  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a list', []],
    ['another version', { version: 2, filters: [row('a', 'A')] }],
    ['no list', { version: 1, filters: {} }],
  ])('reads %s as no filters', (_label, value) => {
    expect(parseWorkspaceFilters(value)).toEqual([])
  })

  it('skips what is malformed and keeps the rest', () => {
    const filters = parseWorkspaceFilters(
      document(
        null,
        'text',
        { id: 'no-filter', displayMode: 'select' },
        row(5, 'Numeric id'),
        row('__proto__', 'Reserved id'),
        { ...row('mode', 'Unknown mode'), displayMode: 'explode' },
        row('type', 'Unknown type', [{ id: 'com.example.Foo' }]),
        row('ok', 'Fine'),
      ),
    )

    expect(filters.map((filter) => filter.id)).toEqual(['ok'])
    expect(({} as any).displayMode).toBeUndefined()
  })

  it('keeps only the known fields', () => {
    const [filter] = parseWorkspaceFilters(
      document({ ...row('a', 'A'), extra: 1 }),
    )
    expect(Object.keys(filter).sort()).toEqual([
      'displayMode',
      'id',
      'name',
      'root',
    ])
  })

  it('keeps the first of two filters with one id', () => {
    expect(
      namesOf(document(row('a', 'First'), row('a', 'Second'), row('b', 'B'))),
    ).toEqual(['First', 'B'])
  })

  it('numbers repeated names, ignoring case', () => {
    expect(
      namesOf(
        document(
          row('a', 'Hubs'),
          row('b', 'hubs'),
          row('c', 'Hubs 2'),
          row('d', 'HUBS'),
        ),
      ),
    ).toEqual(['Hubs', 'hubs 2', 'Hubs 2 2', 'HUBS 3'])
  })

  it('skips a filter nested too deep, and keeps the others', () => {
    let nested: unknown = { id: 'org.cytoscape.DegreeFilter' }
    for (let i = 0; i <= MAX_FILTER_DEPTH; i++) {
      nested = { id: 'org.cytoscape.CompositeFilter', transformers: [nested] }
    }
    expect(
      namesOf(document(row('deep', 'Deep', [nested]), row('ok', 'Fine'))),
    ).toEqual(['Fine'])
  })

  // Each is within the limit of one file; the limit is for the whole list
  it('skips the filters past the limit of conditions', () => {
    const conditions = (count: number) =>
      Array.from({ length: count }, () => ({
        id: 'org.cytoscape.DegreeFilter',
      }))
    expect(
      namesOf(
        document(
          row('a', 'Big', conditions(MAX_FILTER_CONDITIONS - 10)),
          row('b', 'Too many', conditions(20)),
          row('c', 'Fits', conditions(5)),
        ),
      ),
    ).toEqual(['Big', 'Fits'])
  })

  // Trying every number again for each name would exceed the test timeout
  it('reads thousands of filters with the same name quickly', () => {
    const rows = Array.from({ length: 5000 }, (_, i) => row(`f${i}`, 'Same'))
    const names = namesOf(document(...rows))
    expect(new Set(names).size).toBe(5000)
    expect(names[4999]).toBe('Same 5000')
  })
})
