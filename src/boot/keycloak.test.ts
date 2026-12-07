import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  initializeKeycloak,
  isKeycloakEnabled,
  parseUserInfoFromErrorMessage,
} from './keycloak'

const realm = {
  keycloakConfig: {
    url: 'https://kc.example.org/auth2',
    realm: 'ndex',
    clientId: 'cytoscapendex',
  },
}

describe('isKeycloakEnabled', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('is on for a complete keycloakConfig and no disable flag', () => {
    expect(isKeycloakEnabled(realm, undefined)).toBe(true)
    expect(isKeycloakEnabled(realm, '')).toBe(true)
    expect(isKeycloakEnabled(realm, '0')).toBe(true)
  })

  it('is off when VITE_DISABLE_KEYCLOAK is 1 or true', () => {
    expect(isKeycloakEnabled(realm, '1')).toBe(false)
    expect(isKeycloakEnabled(realm, 'true')).toBe(false)
  })

  it('reads VITE_DISABLE_KEYCLOAK from the environment by default', () => {
    vi.stubEnv('VITE_DISABLE_KEYCLOAK', '1')
    expect(isKeycloakEnabled(realm)).toBe(false)
  })

  it('is off when keycloakConfig is omitted or incomplete', () => {
    expect(isKeycloakEnabled({}, undefined)).toBe(false)
    expect(isKeycloakEnabled({ keycloakConfig: null }, undefined)).toBe(false)
    expect(
      isKeycloakEnabled(
        { keycloakConfig: { ...realm.keycloakConfig, clientId: '' } },
        undefined,
      ),
    ).toBe(false)
    expect(
      isKeycloakEnabled(
        { keycloakConfig: { url: 'https://kc.example.org' } },
        undefined,
      ),
    ).toBe(false)
  })
})

describe('initializeKeycloak', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reports Keycloak as disabled when the flag is set', () => {
    vi.stubEnv('VITE_DISABLE_KEYCLOAK', '1')
    expect(initializeKeycloak().enabled).toBe(false)
  })

  it('reports Keycloak as enabled for the committed config', () => {
    vi.stubEnv('VITE_DISABLE_KEYCLOAK', '')
    expect(initializeKeycloak().enabled).toBe(true)
  })
})

describe('parseUserInfoFromErrorMessage', () => {
  it('extracts the user name and email from an NDEx verification error', () => {
    const message =
      'Error: NDEx user account jdoe <jdoe@example.org> is not verified.'

    expect(parseUserInfoFromErrorMessage(message)).toEqual({
      userName: 'jdoe',
      userEmail: 'jdoe@example.org',
    })
  })

  it('supports dots in user names and email locals', () => {
    const message = 'NDEx user account jane.doe <jane.doe@sub.example.org>'

    expect(parseUserInfoFromErrorMessage(message)).toEqual({
      userName: 'jane.doe',
      userEmail: 'jane.doe@sub.example.org',
    })
  })

  it('returns null when the message has no account information', () => {
    expect(parseUserInfoFromErrorMessage('Some other error')).toBeNull()
    expect(parseUserInfoFromErrorMessage('')).toBeNull()
    // Missing the angle-bracketed email
    expect(parseUserInfoFromErrorMessage('NDEx user account jdoe')).toBeNull()
  })
})
