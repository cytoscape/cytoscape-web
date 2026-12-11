import type { KeycloakConfig } from '../AppConfigContext'

/**
 * `keycloakConfig` as `config.json` may hold it: any field can be missing.
 * Typed loosely so a `config.json` that omits it, or holds only part of it,
 * still type-checks.
 */
export interface KeycloakSettings {
  url?: unknown
  realm?: unknown
  clientId?: unknown
}

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value !== ''

/**
 * `VITE_DISABLE_KEYCLOAK` turns sign-in off when it is `1` or `true`, in
 * any case and with surrounding spaces.
 */
export const isKeycloakDisabledFlag = (flag: string | undefined): boolean => {
  const value = flag?.trim().toLowerCase()
  return value === '1' || value === 'true'
}

const KEYCLOAK_FIELDS = ['url', 'realm', 'clientId'] as const

/** The fields of `keycloakConfig` that are missing or empty, in order. */
export const missingKeycloakFields = (settings: KeycloakSettings): string[] =>
  KEYCLOAK_FIELDS.filter((field) => !isNonEmptyString(settings[field]))

/**
 * The startup warning for a `keycloakConfig` that is present but incomplete,
 * most likely a typo in a deployment's `config.json`. Undefined when the
 * config is complete, absent, or the disable flag is set: those are choices.
 */
export const incompleteKeycloakConfigWarning = (
  settings: KeycloakSettings | null | undefined,
  disableFlag: string | undefined,
): string | undefined => {
  if (settings == null || isKeycloakDisabledFlag(disableFlag)) return undefined
  const missing = missingKeycloakFields(settings)
  return missing.length === 0
    ? undefined
    : `keycloakConfig in config.json lacks ${missing.join(', ')}; sign-in is off`
}

/**
 * The Keycloak client settings, or undefined when sign-in is off: the disable
 * flag is set, or `url`, `realm` or `clientId` is missing or empty.
 *
 * No React or keycloak-js import, so `vite.config.ts` can use it too.
 */
export const completeKeycloakConfig = (
  settings: KeycloakSettings | null | undefined,
  disableFlag: string | undefined,
): KeycloakConfig | undefined => {
  if (isKeycloakDisabledFlag(disableFlag) || settings == null) return undefined
  const { url, realm, clientId } = settings
  return isNonEmptyString(url) &&
    isNonEmptyString(realm) &&
    isNonEmptyString(clientId)
    ? { url, realm, clientId }
    : undefined
}

/**
 * Origins the built `index.html` preconnects to: Keycloak's silent-SSO
 * iframe when sign-in is on, and NDEx. `ndexBaseUrl` may be bare
 * (`dev1.ndexbio.org`); an unparseable URL is skipped.
 */
export const bootPreconnectOrigins = (
  config: { keycloakConfig?: KeycloakSettings | null; ndexBaseUrl: string },
  disableFlag: string | undefined,
): string[] => {
  const urls = [
    completeKeycloakConfig(config.keycloakConfig, disableFlag)?.url,
    config.ndexBaseUrl,
  ].filter(isNonEmptyString)
  const origins = urls.flatMap((url) => {
    try {
      return [new URL(url.includes('://') ? url : `https://${url}`).origin]
    } catch {
      return []
    }
  })
  return [...new Set(origins)]
}
