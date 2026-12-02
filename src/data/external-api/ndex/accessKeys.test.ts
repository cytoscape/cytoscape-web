// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'

import {
  clearNdexAccessKeysForTesting,
  getNdexAccessKey,
  rememberNdexAccessKeyFromUrl,
} from './accessKeys'

const NET = '3e906026-ae28-11f1-a428-005056ae3c32'

afterEach(() => {
  clearNdexAccessKeysForTesting()
})

describe('rememberNdexAccessKeyFromUrl', () => {
  it('remembers the key of a network deep link', () => {
    rememberNdexAccessKeyFromUrl(`/0/networks/${NET}`, '?accesskey=key-1')

    expect(getNdexAccessKey(NET)).toBe('key-1')
  })

  it('reads the network id under a base path and with a trailing slash', () => {
    rememberNdexAccessKeyFromUrl(
      `/cytoscape/ws-1/networks/${NET}/`,
      '?selectedNodes=1&accesskey=key-2',
    )

    expect(getNdexAccessKey(NET)).toBe('key-2')
  })

  it('remembers the key of an embed link', () => {
    rememberNdexAccessKeyFromUrl(`/embed/${NET}`, '?accesskey=key-4')

    expect(getNdexAccessKey(NET)).toBe('key-4')
  })

  it('reads an embed link under a base path', () => {
    rememberNdexAccessKeyFromUrl(`/cytoscape/embed/${NET}/`, '?accesskey=key-5')

    expect(getNdexAccessKey(NET)).toBe('key-5')
  })

  it('matches embed and network segments case-insensitively and after percent-decoding while preserving UUID case', () => {
    const upperNet = NET.toUpperCase()
    rememberNdexAccessKeyFromUrl(`/EMBED/${upperNet}`, '?accesskey=key-upper')
    expect(getNdexAccessKey(upperNet)).toBe('key-upper')
    expect(getNdexAccessKey(NET)).toBeUndefined()

    rememberNdexAccessKeyFromUrl(`/%65mbed/${NET}`, '?accesskey=key-pct-lower')
    expect(getNdexAccessKey(NET)).toBe('key-pct-lower')

    rememberNdexAccessKeyFromUrl(`/%45mbed/${NET}/`, '?accesskey=key-pct-upper')
    expect(getNdexAccessKey(NET)).toBe('key-pct-upper')

    rememberNdexAccessKeyFromUrl(
      `/0/NETWORKS/${upperNet}`,
      '?accesskey=key-nets',
    )
    expect(getNdexAccessKey(upperNet)).toBe('key-nets')

    rememberNdexAccessKeyFromUrl(`/embed/%2531`, '?accesskey=key-single-decode')
    expect(getNdexAccessKey('%31')).toBe('key-single-decode')
    expect(getNdexAccessKey('1')).toBeUndefined()
  })

  it('does not treat %2F inside a single segment as a route separator', () => {
    rememberNdexAccessKeyFromUrl(`/embed%2F${NET}`, '?accesskey=key-slash')

    expect(getNdexAccessKey(NET)).toBeUndefined()
  })

  it('ignores a link without a key', () => {
    rememberNdexAccessKeyFromUrl(`/0/networks/${NET}`, '?selectedNodes=1')
    rememberNdexAccessKeyFromUrl(`/0/networks/${NET}`, '?accesskey=')

    expect(getNdexAccessKey(NET)).toBeUndefined()
  })

  it('ignores a key on a path that names no network', () => {
    rememberNdexAccessKeyFromUrl('/0', '?accesskey=key-3')
    rememberNdexAccessKeyFromUrl('/0/networks/', '?accesskey=key-3')
    rememberNdexAccessKeyFromUrl('/embed/', '?accesskey=key-3')

    expect(getNdexAccessKey('')).toBeUndefined()
    expect(getNdexAccessKey('0')).toBeUndefined()
    expect(getNdexAccessKey('embed')).toBeUndefined()
  })

  it('ignores a key when the network id has malformed percent-encoding', () => {
    expect(() =>
      rememberNdexAccessKeyFromUrl('/embed/%', '?accesskey=key-6'),
    ).not.toThrow()
    expect(() =>
      rememberNdexAccessKeyFromUrl('/0/networks/%', '?accesskey=key-6'),
    ).not.toThrow()

    expect(getNdexAccessKey('%')).toBeUndefined()
  })
})
