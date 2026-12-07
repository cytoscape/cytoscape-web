/**
 * What the Explore tab has generated, per network, and the builder's draft.
 * In a store rather than component state because the right pane unmounts the
 * tab whenever another tab is selected or the pane closes. Not persisted:
 * this is a prototype, and a reload starting empty is acceptable.
 */
import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'

import type { IdType } from '../../../models/IdType'
import type { TableKind } from '../model/exploreTypes'
import type { PresetId } from '../model/presets'

export type ExploreItemStatus = 'streaming' | 'done' | 'error'

export interface ExploreItem {
  readonly id: string
  readonly networkId: IdType
  /** Short label for the card header */
  readonly title: string
  /** What the user typed, when the LLM wrote the program */
  readonly request?: string
  /** 'preset' programs come from a template; 'llm' ones from the model */
  readonly origin: 'preset' | 'llm'
  /** The OpenUI Lang program (grows while streaming) */
  readonly source: string
  readonly status: ExploreItemStatus
  readonly error?: string
}

export interface ExploreDraft {
  readonly table: TableKind
  readonly preset: PresetId
  readonly columns: Readonly<Record<string, string>>
  readonly extra: string
  readonly ask: string
}

interface ExploreState {
  readonly items: Record<IdType, ExploreItem[]>
  readonly draft: ExploreDraft
}

interface ExploreActions {
  addItem(item: ExploreItem): void
  updateItem(networkId: IdType, id: string, patch: Partial<ExploreItem>): void
  removeItem(networkId: IdType, id: string): void
  setDraft(patch: Partial<ExploreDraft>): void
}

export const initialDraft: ExploreDraft = {
  table: 'node',
  preset: 'histogram',
  columns: {},
  extra: '',
  ask: '',
}

export const useExploreStore = create(
  immer<ExploreState & ExploreActions>((set) => ({
    items: {},
    draft: initialDraft,

    addItem(item) {
      set((state) => {
        const list = state.items[item.networkId] ?? []
        // Newest first
        state.items[item.networkId] = [item, ...list]
      })
    },

    updateItem(networkId, id, patch) {
      set((state) => {
        const item = state.items[networkId]?.find((i) => i.id === id)
        if (item !== undefined) Object.assign(item, patch)
      })
    },

    removeItem(networkId, id) {
      set((state) => {
        const list = state.items[networkId]
        if (list !== undefined) {
          state.items[networkId] = list.filter((i) => i.id !== id)
        }
      })
    },

    setDraft(patch) {
      set((state) => {
        state.draft = { ...state.draft, ...patch }
      })
    },
  })),
)
