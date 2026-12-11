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

/** `VITE_DISABLE_KEYCLOAK` turns sign-in off when it is `1` or `true`. */
export const isKeycloakDisabledFlag = (flag: string | undefined): boolean =>
  flag === '1' || flag === 'true'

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
