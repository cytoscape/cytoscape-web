import { fireEvent, render, screen } from '@testing-library/react'
import type Keycloak from 'keycloak-js'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { KeycloakContext } from '@/boot/keycloak'
import { LoginButton } from './LoginButton'

const renderWith = (client: Partial<Keycloak>) =>
  render(
    <KeycloakContext.Provider value={client as Keycloak}>
      <LoginButton />
    </KeycloakContext.Provider>,
  )

const signedOutClient = () => ({
  authenticated: false,
  login: vi.fn().mockResolvedValue(undefined),
  logout: vi.fn().mockResolvedValue(undefined),
})

describe('LoginButton', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('starts a Keycloak login when signed out', () => {
    vi.stubEnv('VITE_DISABLE_KEYCLOAK', '')
    const client = signedOutClient()
    renderWith(client)

    fireEvent.click(screen.getByTestId('login-button'))

    expect(client.login).toHaveBeenCalledOnce()
  })

  it('does not redirect to Keycloak when sign-in is disabled', () => {
    vi.stubEnv('VITE_DISABLE_KEYCLOAK', '1')
    const client = signedOutClient()
    renderWith(client)

    fireEvent.click(screen.getByTestId('login-button'))

    expect(client.login).not.toHaveBeenCalled()
    expect(
      screen.getByLabelText('Sign-in is disabled for this instance'),
    ).toBeTruthy()
  })
})
