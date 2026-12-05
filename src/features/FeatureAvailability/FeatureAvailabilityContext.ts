import { createContext } from 'react'

export type FeatureAvailabilityState = {
  /**
   * Cytoscape Desktop availability:
   * - `null`: not yet probed before first-use permission notice acceptance
   * - `true`: Cytoscape Desktop responded OK
   * - `false`: Safari, or Cytoscape Desktop is unreachable
   */
  isCyDeskAvailable: boolean | null
  isSafari: boolean
}

export const FeatureAvailabilityActionType = {
  SET_CYDESK_AVAILABLE: 'SET_CYDESK_AVAILABLE',
  SET_CYDESK_UNAVAILABLE: 'SET_CYDESK_UNAVAILABLE',
  SET_IS_SAFARI: 'SET_IS_SAFARI',
  SET_NOT_SAFARI: 'SET_IS_NOT_SAFARI',
} as const

export type FeatureAvailabilityActionType =
  (typeof FeatureAvailabilityActionType)[keyof typeof FeatureAvailabilityActionType]

export type FeatureAvailabilityAction = {
  type: FeatureAvailabilityActionType
  // payload is not currently used but reserved for future extensibility
  payload?: unknown
}

export const initialState: FeatureAvailabilityState = {
  isCyDeskAvailable: null,
  isSafari: false,
}

export const FeatureAvailabilityContext = createContext<{
  state: FeatureAvailabilityState
  tooltip: string
}>({ state: initialState, tooltip: '' })
