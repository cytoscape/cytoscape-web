import { createContext } from 'react'

import { IdType } from './models/IdType'

/**
 * Configuration for Keycloak authentication
 */
export interface KeycloakConfig {
  url: string
  realm: string
  clientId: string
}

/**
 * Application-wide configuration
 * Loaded from assets/config.json and provided via React context
 */
export interface AppConfig {
  ndexBaseUrl: string
  options?: Record<string, unknown>
  defaultServices: string[]
  /**
   * Omitted (or missing `url`, `realm` or `clientId`): sign-in is off and the
   * app boots signed out — see `isKeycloakEnabled` in `src/boot/keycloak.ts`.
   */
  keycloakConfig?: Partial<KeycloakConfig>
  maxNetworkElementsThreshold: number
  maxEdgeCountThreshold: number
  maxNetworkFileSize: number
  /**
   * Largest CX2 file, in bytes, that a `?import=<url>` link may load
   * (runUrlImports). Defaults to 10 MB. Independent of `maxNetworkFileSize`:
   * neither limit bounds the other.
   */
  maxUrlImportFileSize: number
  /**
   * Networks with at least this many nodes and edges draw with WebGL
   * (CyjsRenderer/cyjsWebgl.ts). The committed config.json sets 10,000.
   * Unset or 0 never uses WebGL.
   */
  webglMinElements?: number
  /**
   * Edges a framed load draws as they are added, before it holds the rest
   * for one draw at the end (CyjsRenderer/framedLoad.ts). Unset: the
   * measured `STREAMED_EDGES` for the instance's renderer.
   */
  framedLoadStreamedEdges?: number
  /**
   * When a framed load shows its held edges before the last one is in
   * (framedLoad.ts `EdgeReleaseSchedule`): release points as edge counts
   * (above 1) or shares (0 to 1), or `{ everyMs }`. Unset: `EDGE_RELEASES`.
   */
  framedLoadEdgeReleases?: readonly number[] | { readonly everyMs: number }
  testNetworks: IdType[]
  urlBaseName: string
  openAIAPIKey: string
  googleAnalyticsId: string
  undoStackSize: number
  errorReportEndpoint: string
  maxErrorReportSnapshotSizeMB: number
  // Origins from which external apps may be installed (App Store CDN, etc.).
  // localhost origins are additionally allowed when the host itself runs on localhost.
  appInstallAllowedOrigins: string[]
  /**
   * Origin of the deployment that may install apps served from localhost, for
   * app developers running a dev server against a shared host.
   *
   * Names the origin it applies to rather than being a boolean, and is honoured
   * only when it matches the origin actually being served — see
   * `isLocalhostAppOptIn`. Absent (the default) means off, so a deployment that
   * says nothing behaves as if this field did not exist.
   */
  allowsLocalhostAppsOn?: string
}

export const defaultAppConfig: AppConfig = {
  ndexBaseUrl: 'https://dev.ndexbio.org',
  keycloakConfig: {
    url: 'https://dev.ndexbio.org/auth2',
    realm: 'ndex',
    clientId: 'localtestclient',
  },
  maxEdgeCountThreshold: 20000,
  maxNetworkElementsThreshold: 20000, // max number of elements (nodes + edges) that can be rendered with cy.js
  maxNetworkFileSize: 524288000, // 500MB in bytes - CX2 file size limit, from NDEx or a local file (networkSizeLimit.ts)
  maxUrlImportFileSize: 10000000, // 10MB in bytes - CX2 file size limit for ?import=<url> links (runUrlImports.ts)
  testNetworks: [
    '4ae2709d-3055-11ec-94bf-525400c25d22',
    '8b3faf53-3056-11ec-94bf-525400c25d22',
    '8b51d7c5-3056-11ec-94bf-525400c25d22',
    '8b957078-3056-11ec-94bf-525400c25d22',
    '8baf882a-3056-11ec-94bf-525400c25d22',
    '8bd2797c-3056-11ec-94bf-525400c25d22',
    'f625f9ef-3055-11ec-94bf-525400c25d22',
    'f950ad02-3055-11ec-94bf-525400c25d22',
    'f96b39e4-3055-11ec-94bf-525400c25d22',
    'f99975d6-3055-11ec-94bf-525400c25d22',
    'f9aeab88-3055-11ec-94bf-525400c25d22',
    'f9ca49da-3055-11ec-94bf-525400c25d22',
    '8bd2797c-3056-11ec-94bf-525400c25d22',
    'ab0eeef6-25bd-11e9-a05d-525400c25d22',
  ],
  defaultServices: [
    'https://cd.ndexbio.org/cy/cytocontainer/v1/updatetablesexample',
  ],
  urlBaseName: '',
  openAIAPIKey: '',
  googleAnalyticsId: '',
  undoStackSize: 20,
  errorReportEndpoint: '',
  maxErrorReportSnapshotSizeMB: 10,
  appInstallAllowedOrigins: ['https://apps.cytoscape.org'],
}

export const AppConfigContext = createContext<AppConfig>(defaultAppConfig)
