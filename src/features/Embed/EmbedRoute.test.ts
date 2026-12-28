import { act, render, screen, waitFor } from '@testing-library/react'
import { createElement } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppConfigContext } from '../../AppConfigContext'
import { DEEP_LINK_TIMEOUT_MS } from '../../boot/steps/resolveDeepLink'
import { withTimeout } from '../../utils/withTimeout'
import * as runEmbedBootModule from '../../boot/steps/runEmbedBoot'
import * as useLoadNetworkIntoStoresModule from '../Workspace/useLoadNetworkIntoStores'
import EmbedRoute, {
  embedLoadTimeoutMs,
  statusForLoadError,
} from './EmbedRoute'

describe('statusForLoadError', () => {
  it('classifies HTTP status errors as unreachable', () => {
    expect(statusForLoadError({ statusCode: 503 }, 'MyNet')).toEqual({
      kind: 'unreachable',
    })
    expect(statusForLoadError({ statusCode: 500 }, 'MyNet')).toEqual({
      kind: 'unreachable',
    })
  })

  it('classifies browser fetch TypeErrors as unreachable', () => {
    expect(
      statusForLoadError(new TypeError('Failed to fetch'), 'MyNet'),
    ).toEqual({ kind: 'unreachable' })
    expect(
      statusForLoadError(
        new TypeError('NetworkError when attempting to fetch resource.'),
        'MyNet',
      ),
    ).toEqual({ kind: 'unreachable' })
    expect(statusForLoadError(new TypeError('Load failed'), 'MyNet')).toEqual({
      kind: 'unreachable',
    })
    expect(statusForLoadError(new TypeError('fetch failed'), 'MyNet')).toEqual({
      kind: 'unreachable',
    })
  })

  it('classifies AbortError and TimeoutError as unreachable', () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
    const timeout = Object.assign(new Error('timed out'), {
      name: 'TimeoutError',
    })
    expect(statusForLoadError(abort, 'MyNet')).toEqual({ kind: 'unreachable' })
    expect(statusForLoadError(timeout, 'MyNet')).toEqual({
      kind: 'unreachable',
    })
  })

  it('classifies NDExNetworkError (offline / no response) as unreachable', () => {
    const ndexOffline = Object.assign(
      new Error('Network error - no response received'),
      {
        name: 'NDExNetworkError',
        statusCode: undefined,
        errorCode: 'NETWORK_ERROR',
      },
    )
    expect(statusForLoadError(ndexOffline, 'MyNet')).toEqual({
      kind: 'unreachable',
    })
  })

  it('classifies withTimeout rejections as unreachable', async () => {
    let caught: unknown
    try {
      await withTimeout(new Promise(() => {}), 1, 'NDEx did not respond')
    } catch (error) {
      caught = error
    }
    expect(statusForLoadError(caught, 'MyNet')).toEqual({
      kind: 'unreachable',
    })
  })

  it('classifies converter or validator TypeErrors as invalid with their message', () => {
    const bug = new TypeError(
      "Cannot read properties of undefined (reading 'nodes')",
    )
    expect(statusForLoadError(bug, 'MyNet')).toEqual({
      kind: 'invalid',
      name: 'MyNet',
      message: "Cannot read properties of undefined (reading 'nodes')",
    })
  })

  it('classifies generic errors as invalid and falls back when message is empty', () => {
    expect(statusForLoadError(new Error('Malformed CX2'), 'MyNet')).toEqual({
      kind: 'invalid',
      name: 'MyNet',
      message: 'Malformed CX2',
    })
    expect(statusForLoadError(new Error(''), 'MyNet')).toEqual({
      kind: 'invalid',
      name: 'MyNet',
      message: 'Unknown error',
    })
    expect(statusForLoadError('unexpected', 'MyNet')).toEqual({
      kind: 'invalid',
      name: 'MyNet',
      message: 'Unknown error',
    })
  })
})

describe('embedLoadTimeoutMs', () => {
  it('uses DEEP_LINK_TIMEOUT_MS when size is missing or zero', () => {
    expect(embedLoadTimeoutMs(undefined)).toBe(DEEP_LINK_TIMEOUT_MS)
    expect(embedLoadTimeoutMs(0)).toBe(DEEP_LINK_TIMEOUT_MS)
  })

  it('scales above DEEP_LINK_TIMEOUT_MS for multi-MB networks and caps at 120s', () => {
    const medium = embedLoadTimeoutMs(15 * 1024 * 1024)
    expect(medium).toBeGreaterThan(DEEP_LINK_TIMEOUT_MS)
    expect(medium).toBeLessThanOrEqual(120_000)
    expect(embedLoadTimeoutMs(100 * 1024 * 1024)).toBe(120_000)
  })
})

describe('EmbedRoute error handling', () => {
  const renderEmbed = (networkId = 'net-1') =>
    render(
      createElement(
        AppConfigContext.Provider,
        {
          value: {
            urlBaseName: '/',
            ndexBaseUrl: 'https://ndexbio.org',
          } as any,
        },
        createElement(
          MemoryRouter,
          { initialEntries: [`/embed/${networkId}`] },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: '/embed/:networkId',
              element: createElement(EmbedRoute),
            }),
          ),
        ),
      ),
    )

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('leaves loading state and shows an error when runEmbedBoot rejects', async () => {
    vi.spyOn(runEmbedBootModule, 'runEmbedBoot').mockRejectedValue(
      new Error('IndexedDB put failed'),
    )
    vi.spyOn(
      useLoadNetworkIntoStoresModule,
      'useLoadNetworkIntoStores',
    ).mockReturnValue(vi.fn())

    renderEmbed('net-db-err')

    await waitFor(() => {
      expect(screen.getByText('IndexedDB put failed')).toBeTruthy()
    })
    expect(screen.queryByText('Loading network…')).toBeNull()
  })

  it('marks isRemoved true when the CX2 load times out so a late result is dropped', async () => {
    vi.useFakeTimers()
    let capturedIsRemoved: (() => boolean) | undefined
    vi.spyOn(runEmbedBootModule, 'runEmbedBoot').mockResolvedValue({
      kind: 'ready',
      summary: {
        name: 'SlowNet',
        cx2FileSize: 0,
      } as any,
    })
    vi.spyOn(
      useLoadNetworkIntoStoresModule,
      'useLoadNetworkIntoStores',
    ).mockReturnValue(
      vi.fn((_id, isRemoved) => {
        capturedIsRemoved = isRemoved
        return new Promise<boolean>(() => {})
      }),
    )

    renderEmbed('net-timeout')

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DEEP_LINK_TIMEOUT_MS + 10)
    })

    expect(screen.getByText('Could not reach NDEx')).toBeTruthy()
    expect(capturedIsRemoved).toBeDefined()
    expect(capturedIsRemoved!()).toBe(true)
  })
})
