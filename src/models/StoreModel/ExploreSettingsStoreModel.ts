// src/models/StoreModel/ExploreSettingsStoreModel.ts
//
// TypeScript interface for the ExploreSettingsStore: whether the experimental
// Explore tab of the right pane is turned on in this browser.

export interface ExploreSettingsState {
  /**
   * Whether the right pane shows the Explore tab. Off until the user turns it
   * on from the Analysis menu; remembered in the profile database.
   */
  readonly enabled: boolean
  /** Whether the saved value has been read (false until then, `enabled` is the default). */
  readonly hydrated: boolean
}

export interface ExploreSettingsActions {
  /** Turn the tab on or off and remember the choice. */
  setEnabled(enabled: boolean): void
  /** Read the saved value once; later calls do nothing. */
  hydrate(): Promise<void>
}

export type ExploreSettingsStoreModel = ExploreSettingsState &
  ExploreSettingsActions
