// src/data/hooks/stores/ExploreSettingsStore.ts
//
// Whether the experimental Explore tab is on in this browser. It lives in a
// store, not in the Explore feature, because src/app-api/core/panelApi.ts
// lists the right pane's tabs outside React. The choice is a browser setting,
// so it goes to the profile database (see src/data/db/profileDb.ts), which a
// workspace reset never clears. Kept import-light, like SidePanelStore.

import { create } from 'zustand'

import { logStore } from '../../../debug'
import type { ExploreSettingsStoreModel } from '../../../models/StoreModel/ExploreSettingsStoreModel'
import { getProfileSetting, putProfileSetting } from '../../db/profileDb'

/** `settings` row of the profile database holding the on/off choice. */
export const EXPLORE_ENABLED_SETTING = 'exploreTabEnabled'

// Hydration runs once per page; a second caller waits on the same read.
let hydration: Promise<void> | null = null

export const useExploreSettingsStore = create<ExploreSettingsStoreModel>(
  (set, get) => ({
    enabled: false,
    hydrated: false,

    setEnabled(enabled: boolean) {
      // A choice made before the read lands wins over the stored value.
      set({ enabled, hydrated: true })
      putProfileSetting(EXPLORE_ENABLED_SETTING, enabled).catch((e) => {
        logStore.warn('[ExploreSettingsStore] Could not save the setting', e)
      })
    },

    hydrate() {
      if (hydration === null) {
        hydration = getProfileSetting(EXPLORE_ENABLED_SETTING).then(
          (stored) => {
            if (get().hydrated) return
            // A stored row is untrusted input: only a real boolean counts.
            set({ enabled: stored === true, hydrated: true })
          },
        )
      }
      return hydration
    },
  }),
)

/** Forget the one-shot hydration between tests. Not for production use. */
export const resetExploreSettingsForTesting = (): void => {
  hydration = null
  useExploreSettingsStore.setState({ enabled: false, hydrated: false })
}
