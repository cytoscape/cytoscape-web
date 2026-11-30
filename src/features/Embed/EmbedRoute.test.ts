import { describe, expect, it } from 'vitest'

import { withTimeout } from '../../boot/steps/resolveDeepLink'
import { statusForLoadError } from './EmbedRoute'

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
