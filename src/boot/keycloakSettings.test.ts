// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  bootPreconnectOrigins,
  completeKeycloakConfig,
  isKeycloakDisabledFlag,
} from './keycloakSettings'

const settings = {
  url: 'https://kc.example.org/auth2',
  realm: 'ndex',
  clientId: 'cytoscapendex',
}

describe('isKeycloakDisabledFlag', () => {
  it('is true only for 1 and true', () => {
    expect(isKeycloakDisabledFlag('1')).toBe(true)
    expect(isKeycloakDisabledFlag('true')).toBe(true)
    expect(isKeycloakDisabledFlag(undefined)).toBe(false)
    expect(isKeycloakDisabledFlag('')).toBe(false)
    expect(isKeycloakDisabledFlag('0')).toBe(false)
  })
})

describe('completeKeycloakConfig', () => {
  it('returns the settings when they are complete and no flag is set', () => {
    expect(completeKeycloakConfig(settings, '')).toEqual(settings)
  })

  it('returns undefined when the disable flag is set', () => {
    expect(completeKeycloakConfig(settings, '1')).toBeUndefined()
  })

  it('returns undefined for missing or incomplete settings', () => {
    expect(completeKeycloakConfig(undefined, '')).toBeUndefined()
    expect(completeKeycloakConfig(null, '')).toBeUndefined()
    expect(completeKeycloakConfig({ url: settings.url }, '')).toBeUndefined()
    expect(
      completeKeycloakConfig({ ...settings, realm: '' }, ''),
    ).toBeUndefined()
  })
})

describe('bootPreconnectOrigins', () => {
  const config = { keycloakConfig: settings, ndexBaseUrl: 'dev1.ndexbio.org' }

  it('preconnects to Keycloak and NDEx when sign-in is on', () => {
    expect(bootPreconnectOrigins(config, '')).toEqual([
      'https://kc.example.org',
      'https://dev1.ndexbio.org',
    ])
  })

  it('skips Keycloak when the disable flag is set', () => {
    expect(bootPreconnectOrigins(config, 'true')).toEqual([
      'https://dev1.ndexbio.org',
    ])
  })

  it('skips Keycloak when keycloakConfig is omitted', () => {
    expect(
      bootPreconnectOrigins({ ndexBaseUrl: 'dev1.ndexbio.org' }, ''),
    ).toEqual(['https://dev1.ndexbio.org'])
  })

  it('lists a shared origin once', () => {
    expect(
      bootPreconnectOrigins(
        {
          keycloakConfig: {
            ...settings,
            url: 'https://dev1.ndexbio.org/auth2',
          },
          ndexBaseUrl: 'dev1.ndexbio.org',
        },
        '',
      ),
    ).toEqual(['https://dev1.ndexbio.org'])
  })
})
