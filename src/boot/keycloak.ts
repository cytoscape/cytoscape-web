import { NDExAuthError, NDExClient } from '@js4cytoscape/ndex-client'
import Keycloak from 'keycloak-js'
import { createContext } from 'react'

import appConfig from '../assets/config.json'
import { getNDExBaseUrl } from '../data/external-api/ndex/config'
import { logStartup } from '../debug'
import {
  completeKeycloakConfig,
  incompleteKeycloakConfigWarning,
  KeycloakSettings,
} from './keycloakSettings'

export const KeycloakContext = createContext<Keycloak>(new Keycloak())

export interface UserVerificationStatus {
  isVerified: boolean
  userName?: string
  userEmail?: string
}

/**
 * Parses the NDEx error message to extract user information
 * @param errorMessage - The error message from NDEx API
 * @returns User name and email if found, null otherwise
 *
 * At module scope rather than inside initializeKeycloak so it can be tested
 * directly — the regex is the whole behaviour and it is easy to get wrong.
 */
export const parseUserInfoFromErrorMessage = (
  errorMessage: string,
): { userName: string; userEmail: string } | null => {
  const userInfoPattern = /NDEx user account ([\w.]+) <([\w.]+@[\w.]+)>/
  const match = errorMessage.match(userInfoPattern)

  if (match) {
    const userName = match[1]
    const userEmail = match[2]
    return { userName, userEmail }
  }
  return null
}

// Typed loosely: config.json may omit keycloakConfig or hold part of it, and
// its inferred JSON type would then have no such property.
const bundledConfig: {
  keycloakConfig?: KeycloakSettings | null
  urlBaseName: string
} = appConfig

/**
 * Whether this instance signs in through Keycloak.
 *
 * Off when `VITE_DISABLE_KEYCLOAK` is `1` or `true`, or when `config.json`
 * omits `keycloakConfig` (or any of `url`, `realm`, `clientId`). The NDEx
 * Keycloak accepts only `http://localhost:5500` as a local redirect, so a
 * second local instance on another port turns sign-in off and boots signed
 * out instead of failing the SSO check.
 *
 * The flag default is read at call time, so tests can `vi.stubEnv` it.
 */
export const isKeycloakEnabled = (
  config: { keycloakConfig?: KeycloakSettings | null } = bundledConfig,
  disableFlag: string | undefined = import.meta.env.VITE_DISABLE_KEYCLOAK,
): boolean =>
  completeKeycloakConfig(config.keycloakConfig, disableFlag) !== undefined

export const initializeKeycloak = () => {
  const { urlBaseName } = bundledConfig
  const settings = completeKeycloakConfig(
    bundledConfig.keycloakConfig,
    import.meta.env.VITE_DISABLE_KEYCLOAK,
  )
  const enabled = settings !== undefined
  const warning = incompleteKeycloakConfigWarning(
    bundledConfig.keycloakConfig,
    import.meta.env.VITE_DISABLE_KEYCLOAK,
  )
  if (warning) logStartup.warn('[boot]: ' + warning)

  // Disabled: an unconfigured client that is never initialized. Its
  // `authenticated` stays undefined, so every consumer reads it as signed out.
  const keycloak = settings ? new Keycloak(settings) : new Keycloak()

  const handleVerify = async () => {
    window.location.reload()
  }

  const handleCancel = () => {
    keycloak.logout({ redirectUri: window.location.origin + urlBaseName })
  }

  // Function to check if the user's email is verified
  const checkUserVerification = async (): Promise<UserVerificationStatus> => {
    try {
      const ndexClient = new NDExClient({
        baseURL: getNDExBaseUrl(),
        auth: {
          type: 'oauth',
          idToken: keycloak.token as string,
        },
      })
      await ndexClient.user.authenticate()
      return {
        isVerified: true,
      }
    } catch (e) {
      // If response contains the verification error, trigger verification modal
      if (
        e instanceof NDExAuthError &&
        e.errorCode === 'NDEx_User_Account_Not_Verified'
      ) {
        const userInfo = parseUserInfoFromErrorMessage(e.message)
        return {
          isVerified: false,
          userName: userInfo?.userName,
          userEmail: userInfo?.userEmail,
        }
      }
      return {
        isVerified: true,
      }
    }
  }

  return {
    enabled,
    keycloak,
    handleVerify,
    handleCancel,
    checkUserVerification,
  }
}
