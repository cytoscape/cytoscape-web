// @vitest-environment node
import orderBy from 'lodash/orderBy'
import { describe, expect, it } from 'vitest'

import {
  elementIdSortKeys,
  getElementId,
  ID_COLUMN_ID,
  ID_COLUMN_TITLE,
} from './idColumn'

describe('getElementId (CW-537)', () => {
  it('returns the node id unchanged', () => {
    expect(getElementId({ id: '123' })).toBe('123')
  })

  it('keeps the edge id "e" prefix so it round-trips through the URL param', () => {
    expect(getElementId({ id: 'e42' })).toBe('e42')
  })

  it('coerces non-string ids to strings', () => {
    expect(getElementId({ id: 7 as unknown as string })).toBe('7')
  })

  it('returns an empty string when there is no id', () => {
    expect(getElementId(undefined)).toBe('')
    expect(getElementId(null)).toBe('')
    expect(getElementId({})).toBe('')
  })

  it('exposes a stable virtual column id and title', () => {
    expect(ID_COLUMN_ID).toBe('__elementId')
    expect(ID_COLUMN_TITLE).toBe('ID')
  })
})

const sort = (ids: unknown[]): unknown[] =>
  orderBy(
    ids.map((id) => ({ id })),
    elementIdSortKeys,
  ).map((row) => row.id)

describe('elementIdSortKeys', () => {
  it('orders numbered ids by number', () => {
    expect(sort(['10', '9', '1'])).toEqual(['1', '9', '10'])
    expect(sort(['e10', 'e9', 'e1'])).toEqual(['e1', 'e9', 'e10'])
  })

  it('reads a sign on the ids the app and CX2 files use', () => {
    expect(sort(['1', '-1', '0', '-10'])).toEqual(['-10', '-1', '0', '1'])
    expect(sort(['e1', 'e-1', 'e-10'])).toEqual(['e-10', 'e-1', 'e1'])
  })

  it('reads the hyphen of other ids as text', () => {
    expect(sort(['node-10', 'node-2', 'node-1'])).toEqual([
      'node-1',
      'node-2',
      'node-10',
    ])
  })

  it('orders other ids as text', () => {
    expect(sort(['b-1x', 'a', 'b'])).toEqual(['a', 'b', 'b-1x'])
  })

  it('accepts an empty, missing or very long id', () => {
    const long = '9'.repeat(400)
    expect(sort([long, '1', undefined, ''])).toHaveLength(4)
  })
})
