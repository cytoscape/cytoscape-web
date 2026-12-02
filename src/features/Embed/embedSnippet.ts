import { EMBED_ROUTE_SEGMENT } from '@/data/db/dbScope'
import { normalizeBaseName } from '@/features/FloatingToolBar/shareUrl'
import { IdType } from '@/models/IdType'
import { CELL_VIEW_TAB_INDEX, EMBED_PARAMS } from './embedParams'

/** Selection is encoded when the selected count is at or below this cap. */
export const MAX_EMBED_SELECTED_IDS = 300

export const DEFAULT_EMBED_WIDTH = '100%'
export const DEFAULT_EMBED_HEIGHT = '600'

export interface EmbedUrlOptions {
  /** Selected nodes of a plain network. */
  selectedNodes?: IdType[]
  /** Selected edges of a plain network. */
  selectedEdges?: IdType[]
  /** Selected subsystem of a hierarchy. */
  subsystemId?: IdType
  /** Selected nodes in that subsystem's interaction network. */
  subnetworkNodeIds?: IdType[]
  /** Hierarchy tab to show first (`0` Tree View, `1` Cell View). */
  networkViewTab?: number
  /** NDEx share-link key for an unlisted network. */
  accessKey?: string
}

export interface EmbedIframeOptions {
  width?: string
  height?: string
  title?: string
}

const DIMENSION_PATTERN = /^(?:[1-9]\d*(?:px|%)?)$/

/**
 * True when a width or height input is a positive integer, pixel value, or
 * percentage (for example `600`, `600px`, `100%`).
 */
export const isValidEmbedDimension = (value: string): boolean =>
  DIMENSION_PATTERN.test(value.trim())

const escapeHtmlAttr = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

/**
 * Builds an embed URL of the form
 * `<origin><baseName>/embed/<networkId>?<query>`.
 */
export const buildEmbedUrl = (
  origin: string,
  baseName: string | undefined,
  networkId: IdType,
  options: EmbedUrlOptions = {},
): string => {
  const url = new URL(origin)
  const base = normalizeBaseName(baseName)
  url.pathname = `${base}/${EMBED_ROUTE_SEGMENT}`.replace(/\/{2,}/g, '/')
  url.pathname += `/${encodeURIComponent(networkId)}`

  const params = new URLSearchParams()
  const {
    selectedNodes = [],
    selectedEdges = [],
    subsystemId,
    subnetworkNodeIds = [],
    networkViewTab,
    accessKey,
  } = options

  if (subsystemId !== undefined) {
    params.set(EMBED_PARAMS.selectedNodes, subsystemId)
    if (
      subnetworkNodeIds.length > 0 &&
      subnetworkNodeIds.length <= MAX_EMBED_SELECTED_IDS
    ) {
      params.set(
        EMBED_PARAMS.selectedSubnetworkNodes,
        subnetworkNodeIds.join(' '),
      )
    }
  } else {
    if (
      selectedNodes.length > 0 &&
      selectedNodes.length <= MAX_EMBED_SELECTED_IDS
    ) {
      params.set(EMBED_PARAMS.selectedNodes, selectedNodes.join(' '))
    }
    if (
      selectedEdges.length > 0 &&
      selectedEdges.length <= MAX_EMBED_SELECTED_IDS
    ) {
      params.set(EMBED_PARAMS.selectedEdges, selectedEdges.join(' '))
    }
  }

  if (networkViewTab !== undefined && networkViewTab !== CELL_VIEW_TAB_INDEX) {
    params.set(EMBED_PARAMS.networkViewTab, String(networkViewTab))
  }

  const trimmedKey = accessKey?.trim()
  if (trimmedKey) {
    params.set(EMBED_PARAMS.accessKey, trimmedKey)
  }

  url.search = params.toString()
  return url.toString()
}

/**
 * Builds a ready-to-paste `<iframe>` snippet for an embed URL.
 */
export const buildEmbedIframeHtml = (
  embedUrl: string,
  options: EmbedIframeOptions = {},
): string => {
  const rawWidth = options.width?.trim() ?? ''
  const rawHeight = options.height?.trim() ?? ''
  const width = isValidEmbedDimension(rawWidth) ? rawWidth : DEFAULT_EMBED_WIDTH
  const height = isValidEmbedDimension(rawHeight)
    ? rawHeight
    : DEFAULT_EMBED_HEIGHT
  const title = options.title?.trim()

  const attrs = [
    `src="${escapeHtmlAttr(embedUrl)}"`,
    `width="${escapeHtmlAttr(width)}"`,
    `height="${escapeHtmlAttr(height)}"`,
    'style="border: 1px solid #ccc; border-radius: 4px;"',
    ...(title ? [`title="${escapeHtmlAttr(title)}"`] : []),
  ]

  return `<iframe ${attrs.join(' ')}></iframe>`
}
