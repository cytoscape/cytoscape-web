import { describe, expect, it } from 'vitest'
import { AppStatus } from '../../models/AppModel/AppStatus'
import {
  InstalledClientApp,
  InstalledServiceApp,
} from '../../models/AppModel/InstalledApp'
import { deriveAppOptions } from './useSaveWorkspaceToNDEx'

const installed = (id: string, status: AppStatus): InstalledClientApp => ({
  type: 'client',
  id,
  entry: {
    id,
    url: `https://apps.cytoscape.org/web/${id}/1.0.0/remoteEntry.js`,
    author: 'Test',
  },
  status,
  source: 'appstore',
  installedAt: '2026-06-01T00:00:00.000Z',
})

const service = (url: string): InstalledServiceApp => ({
  type: 'service',
  id: url,
  metadata: {
    name: 'Service',
    version: '1.0.0',
    cyWebActions: [],
    cyWebMenuItem: { root: 'Apps', path: [] },
    author: null,
    citation: null,
    parameters: [],
  },
  source: 'appstore',
  installedAt: '2026-06-01T00:00:00.000Z',
})

describe('deriveAppOptions', () => {
  it('returns empty options when nothing is installed', () => {
    expect(deriveAppOptions([])).toEqual({
      activeApps: [],
      installedApps: [],
      serviceApps: [],
    })
  })

  it('writes client apps in the format kept since before #1026', () => {
    const { installedApps } = deriveAppOptions([
      installed('a', AppStatus.Active),
      installed('b', AppStatus.Inactive),
    ])

    // No `type` or `id`: older hosts read `entry`, `status`, `source` and
    // `installedAt`.
    expect(installedApps).toEqual([
      {
        entry: installed('a', AppStatus.Active).entry,
        status: AppStatus.Active,
        source: 'appstore',
        installedAt: '2026-06-01T00:00:00.000Z',
      },
      {
        entry: installed('b', AppStatus.Inactive).entry,
        status: AppStatus.Inactive,
        source: 'appstore',
        installedAt: '2026-06-01T00:00:00.000Z',
      },
    ])
  })

  it('derives activeApps (ids) from client apps with Active status', () => {
    const list = [
      installed('a', AppStatus.Active),
      installed('b', AppStatus.Inactive),
      installed('c', AppStatus.Active),
    ]
    expect(deriveAppOptions(list).activeApps).toEqual(['a', 'c'])
  })

  it('lists service apps by URL, apart from the client apps', () => {
    const options = deriveAppOptions([
      installed('a', AppStatus.Active),
      service('https://service.example.org/v1'),
    ])

    expect(options.serviceApps).toEqual(['https://service.example.org/v1'])
    expect(options.installedApps).toHaveLength(1)
    expect(options.activeApps).toEqual(['a'])
  })
})
