// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { AppLoadFailure } from '../AppLoadFailure'
import {
  appLoadFailureMessage,
  appLoadFailureToast,
  workspaceRestoreAppNoticeMessage,
} from './appLoadFailureMessage'

describe('appLoadFailureMessage', () => {
  it('carries both ids verbatim for a mis-packaged bundle', () => {
    const message = appLoadFailureMessage({
      code: 'id-mismatch',
      url: 'https://apps-stage.cytoscape.org/web/chrisapp/0.2.0/remoteEntry.js',
      expected: 'chrisapp',
      received: 'chrisApp',
    })

    // The user can fix nothing here; the message has to be reportable to the
    // publisher, which means both ids, case intact.
    expect(message).toContain('"chrisApp"')
    expect(message).toContain('"chrisapp"')
    expect(message).toContain('mis-packaged')
  })

  it('names the URL and the thrown message for a fetch failure', () => {
    const message = appLoadFailureMessage({
      code: 'fetch-failed',
      url: 'https://apps-stage.cytoscape.org/web/nope/remoteEntry.js',
      message: 'HTTP 404',
    })

    expect(message).toContain(
      'https://apps-stage.cytoscape.org/web/nope/remoteEntry.js',
    )
    expect(message).toContain('HTTP 404')
    expect(message).toContain('Reload the page')
  })

  it('names the rejected origin', () => {
    expect(
      appLoadFailureMessage({
        code: 'origin-blocked',
        url: 'https://evil.example.com/remoteEntry.js',
      }),
    ).toContain('https://evil.example.com/remoteEntry.js')
  })

  // A core app now loads without a click, so an app this host cannot run has
  // to say why on its row rather than run anyway (review of the core-apps
  // change).
  it('names the required and the running host version', () => {
    expect(
      appLoadFailureMessage({
        code: 'incompatible-host',
        range: '>=999.0.0',
        hostVersion: '1.1.1',
      }),
    ).toBe(
      'Needs Cytoscape Web >=999.0.0; this is 1.1.1. It stays off until a version that supports this Cytoscape Web is available.',
    )
    expect(
      appLoadFailureMessage({ code: 'incompatible-host', range: '>=2.0.0' }),
    ).toBe(
      'Needs Cytoscape Web >=2.0.0. It stays off until a version that supports this Cytoscape Web is available.',
    )
  })

  it('returns non-empty text for every code', () => {
    const failures: AppLoadFailure[] = [
      { code: 'origin-blocked', url: 'https://a/b.js' },
      { code: 'fetch-failed', url: 'https://a/b.js', message: 'x' },
      { code: 'no-app-config', url: 'https://a/b.js' },
      {
        code: 'id-mismatch',
        url: 'https://a/b.js',
        expected: 'a',
        received: 'b',
      },
      { code: 'mount-failed', message: 'x' },
      { code: 'incompatible-host', range: '>=2.0.0', hostVersion: '1.1.1' },
    ]

    for (const failure of failures) {
      expect(appLoadFailureMessage(failure).length).toBeGreaterThan(0)
    }
  })

  it('prefixes the app name for a toast', () => {
    expect(
      appLoadFailureToast('chrisapp app', {
        code: 'mount-failed',
        message: 'boom',
      }),
    ).toBe(
      'Could not load "chrisapp app". The app loaded but failed to start: boom',
    )
  })
})

describe('workspaceRestoreAppNoticeMessage', () => {
  it('returns an empty string when there are no items', () => {
    expect(workspaceRestoreAppNoticeMessage([])).toBe('')
  })

  it('formats a single origin-blocked app', () => {
    expect(
      workspaceRestoreAppNoticeMessage([
        { name: 'Foo', reason: 'origin-blocked' },
      ]),
    ).toBe(
      "1 app from this workspace was turned off: Foo isn't from an allowed source.",
    )
  })

  it('formats a single incompatible-host app', () => {
    expect(
      workspaceRestoreAppNoticeMessage([
        { name: 'Bar', reason: 'incompatible-host' },
      ]),
    ).toBe(
      '1 app from this workspace was turned off: Bar needs a newer Cytoscape Web.',
    )
  })

  it('formats multiple turned-off apps with mixed reasons', () => {
    expect(
      workspaceRestoreAppNoticeMessage([
        { name: 'Foo', reason: 'origin-blocked' },
        { name: 'Bar', reason: 'incompatible-host' },
      ]),
    ).toBe(
      "2 apps from this workspace were turned off: Foo isn't from an allowed source; Bar needs a newer Cytoscape Web.",
    )
  })

  it('formats standalone invalid entries', () => {
    expect(
      workspaceRestoreAppNoticeMessage([{ name: 'Bad', reason: 'invalid' }]),
    ).toBe('1 invalid app entry from this workspace was skipped: Bad.')
    expect(
      workspaceRestoreAppNoticeMessage([
        { name: 'Bad1', reason: 'invalid' },
        { name: 'Bad2', reason: 'invalid' },
      ]),
    ).toBe(
      '2 invalid app entries from this workspace were skipped: Bad1; Bad2.',
    )
  })

  it('combines turned-off apps and skipped invalid entries cleanly', () => {
    expect(
      workspaceRestoreAppNoticeMessage([
        { name: 'Foo', reason: 'origin-blocked' },
        { name: 'Bad', reason: 'invalid' },
      ]),
    ).toBe(
      "1 app from this workspace was turned off: Foo isn't from an allowed source. 1 invalid app entry was skipped: Bad.",
    )
  })
})
