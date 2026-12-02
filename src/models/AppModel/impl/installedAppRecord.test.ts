// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { logApp, logModel } from '../../../debug'
import { InstalledClientApp, InstalledServiceApp } from '../InstalledApp'
import { ServiceApp } from '../ServiceApp'
import {
  clientAppFromWorkspaceRecord,
  isHttpUrl,
  parseInstalledApp,
  parseInstalledApps,
  parseManifestSource,
  serviceAppFromLegacyRow,
  toServiceApp,
  toWorkspaceInstalledApp,
  withoutUrl,
} from './installedAppRecord'

const client: InstalledClientApp = {
  type: 'client',
  id: 'hello',
  entry: {
    id: 'hello',
    url: 'https://apps.cytoscape.org/web/hello/1.0.0/remoteEntry.js',
    author: 'Test',
    version: '1.0.0',
  },
  status: 'active',
  source: 'appstore',
  installedAt: '2026-12-01T00:00:00.000Z',
}

const service: InstalledServiceApp = {
  type: 'service',
  id: 'https://service.example.org/v1',
  metadata: {
    name: 'Service',
    version: '1.0.0',
    cyWebActions: ['updateNetwork'],
    cyWebMenuItem: { root: 'Apps', path: [{ name: 'Service', gravity: 0 }] },
    author: null,
    citation: null,
    parameters: [],
  },
  source: 'appstore',
  installedAt: '2026-12-01T00:00:00.000Z',
}

beforeEach(() => {
  vi.spyOn(logModel, 'warn').mockImplementation(() => {})
  vi.spyOn(logApp, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('parseInstalledApp', () => {
  it('accepts a valid client and a valid service record', () => {
    expect(parseInstalledApp(client)).toEqual(client)
    expect(parseInstalledApp(service)).toEqual(service)
  })

  it('returns fresh objects, never the stored row', () => {
    const parsed = parseInstalledApp(client)

    expect(parsed).not.toBe(client)
    expect(parsed?.type === 'client' && parsed.entry).not.toBe(client.entry)
  })

  it.each([
    ['null', null],
    ['an array', [client]],
    ['a string', 'client'],
    ['an unknown type', { ...client, type: 'plugin' }],
    ['a client without a url', { ...client, entry: { id: 'hello' } }],
    [
      'a client loading a javascript: URL',
      { ...client, entry: { ...client.entry, url: 'javascript:alert(1)' } },
    ],
    ['a client whose key and entry disagree', { ...client, id: 'other' }],
    ['a client with an unknown status', { ...client, status: 'running' }],
    ['a client with an unknown source', { ...client, source: 'ndex' }],
    ['a client without an install time', { ...client, installedAt: 1 }],
    [
      'a service without a name',
      { ...service, metadata: { ...service.metadata, name: '' } },
    ],
    [
      'a service whose cyWebActions is not a list',
      { ...service, metadata: { ...service.metadata, cyWebActions: 'x' } },
    ],
    ['a service without metadata', { ...service, metadata: undefined }],
    ['a service with a relative URL', { ...service, id: '/service' }],
    [
      'a service with a javascript: URL',
      { ...service, id: 'javascript:alert(1)' },
    ],
  ])('rejects %s', (_what, row) => {
    expect(parseInstalledApp(row)).toBeUndefined()
  })

  it('accepts a service that declares no cyWebActions, as registration does', () => {
    // Services in the wild register with nothing but a name and parameters
    // (serviceMetadataSchema.ts); a stored one must load back the same way.
    const { cyWebActions: _actions, ...bare } = service.metadata

    expect(parseInstalledApp({ ...service, metadata: bare })).toBeDefined()
  })

  it('does not let a stored row pollute Object.prototype', () => {
    const row = JSON.parse(
      `{"type":"service","id":"https://service.example.org/v1","source":"appstore","installedAt":"x","metadata":{"name":"S","parameters":[],"__proto__":{"polluted":true}}}`,
    )

    parseInstalledApp(row)

    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})

describe('parseInstalledApps', () => {
  it('skips and logs invalid rows, keeping the valid ones in order', () => {
    const records = parseInstalledApps(
      [client, { type: 'client' }, service],
      'test',
    )

    expect(records).toEqual([client, service])
    expect(logModel.warn).toHaveBeenCalledTimes(1)
  })
})

describe('legacy shapes', () => {
  it('reads a client app as the workspace row kept it', () => {
    expect(
      clientAppFromWorkspaceRecord(toWorkspaceInstalledApp(client)),
    ).toEqual(client)
  })

  it('rejects a workspace record without an entry', () => {
    expect(clientAppFromWorkspaceRecord({ status: 'active' })).toBeUndefined()
    expect(clientAppFromWorkspaceRecord(undefined)).toBeUndefined()
  })

  it('reads a row of the old serviceApps table as an App Store install', () => {
    const row: ServiceApp = toServiceApp(service)

    expect(serviceAppFromLegacyRow(row, '2026-12-01T00:00:00.000Z')).toEqual(
      service,
    )
  })

  it('rejects a service row without a URL', () => {
    expect(
      serviceAppFromLegacyRow(service.metadata, '2026-12-01T00:00:00.000Z'),
    ).toBeUndefined()
  })
})

describe('conversions', () => {
  it('round-trips a service app between record and session shapes', () => {
    const app = toServiceApp(service)

    expect(app.url).toBe(service.id)
    expect(withoutUrl(app)).toEqual(service.metadata)
  })

  it('writes a client record in the format NDEx workspaces carry', () => {
    expect(toWorkspaceInstalledApp(client)).toEqual({
      entry: client.entry,
      status: client.status,
      source: client.source,
      installedAt: client.installedAt,
    })
  })
})

describe('isHttpUrl', () => {
  it.each([
    ['https://a.example.org/x', true],
    ['http://localhost:2222/remoteEntry.js', true],
    ['javascript:alert(1)', false],
    ['data:text/javascript,alert(1)', false],
    ['/relative', false],
    ['', false],
    [42, false],
  ])('%s → %s', (value, expected) => {
    expect(isHttpUrl(value)).toBe(expected)
  })
})

describe('parseManifestSource', () => {
  it('accepts a URL source and an inline source', () => {
    const url = { type: 'url', url: 'https://apps.example.org/apps.json' }
    const inline = { type: 'inline', content: '[]' }

    expect(parseManifestSource(url)).toEqual(url)
    expect(parseManifestSource(inline)).toEqual(inline)
  })

  it('treats nothing saved as no source', () => {
    expect(parseManifestSource(undefined)).toBeUndefined()
    expect(logModel.warn).not.toHaveBeenCalled()
  })

  it.each([
    ['an unknown type', { type: 'ftp', url: 'x' }],
    ['a URL source without a URL', { type: 'url', url: 'not a url' }],
    ['an inline source without content', { type: 'inline' }],
    ['a string', 'https://apps.example.org/apps.json'],
  ])('rejects %s', (_what, value) => {
    expect(parseManifestSource(value)).toBeUndefined()
    expect(logModel.warn).toHaveBeenCalled()
  })
})
