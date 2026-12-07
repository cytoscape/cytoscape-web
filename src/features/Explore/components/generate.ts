/**
 * Starting a generation: from a preset (no LLM), or from the LLM with the
 * table summaries and an optional starting program. Kept out of the
 * components so the streaming and cancellation logic is testable.
 */
import { useTableStore } from '../../../data/hooks/stores/TableStore'
import { logUi } from '../../../debug'
import type { IdType } from '../../../models/IdType'
import {
  type LLMRequestOptions,
  streamChatCompletion,
} from '../../LLMQuery/api/chatgpt'
import { exploreLibrary } from '../library/exploreLibrary'
import type { TableKind } from '../model/exploreTypes'
import { buildPresetProgram, getPreset, type PresetId } from '../model/presets'
import {
  buildSystemPrompt,
  buildUserMessage,
  extractProgram,
  MAX_REPLY_TOKENS,
} from '../model/prompt'
import { summarizeTable, type TableSummary } from '../model/tableSchema'
import { useExploreStore } from '../store/exploreStore'

// In-flight LLM requests, by item id, so removing a card cancels its request
const inFlight = new Map<string, AbortController>()

let counter = 0
const newId = (): string => `explore-${Date.now().toString(36)}-${++counter}`

/** Summaries of both tables of a network, for the prompt. */
export const summarizeNetwork = (networkId: IdType): TableSummary[] => {
  const tables = useTableStore.getState().tables[networkId]
  if (tables === undefined) return []
  return [
    summarizeTable(tables.nodeTable, 'node'),
    summarizeTable(tables.edgeTable, 'edge'),
  ]
}

/** Render a preset at once; returns the new item's id. */
export const generateFromPreset = (
  networkId: IdType,
  presetId: PresetId,
  table: TableKind,
  columns: Readonly<Record<string, string>>,
): string => {
  const summary = summarizeNetwork(networkId).find((s) => s.table === table)
  if (summary === undefined) throw new Error('The network is not loaded')
  const source = buildPresetProgram(presetId, table, columns, summary)
  const id = newId()
  useExploreStore.getState().addItem({
    id,
    networkId,
    title: getPreset(presetId).label,
    origin: 'preset',
    source,
    status: 'done',
  })
  return id
}

/**
 * Ask the LLM for a program; the card streams in as the reply arrives.
 * Returns the new item's id at once; the request continues in the
 * background and updates the item.
 */
export const generateWithLLM = (
  networkId: IdType,
  request: string,
  llm: LLMRequestOptions,
  startingProgram?: string,
  title = 'Generated',
): string => {
  const id = newId()
  const store = useExploreStore.getState()
  store.addItem({
    id,
    networkId,
    title,
    request,
    origin: 'llm',
    source: '',
    status: 'streaming',
  })

  const controller = new AbortController()
  inFlight.set(id, controller)
  const messages = [
    { role: 'system' as const, content: buildSystemPrompt(exploreLibrary) },
    {
      role: 'user' as const,
      content: buildUserMessage(
        summarizeNetwork(networkId),
        request,
        startingProgram,
      ),
    },
  ]

  void streamChatCompletion(
    messages,
    { ...llm, maxTokens: MAX_REPLY_TOKENS, signal: controller.signal },
    (text) => {
      useExploreStore
        .getState()
        .updateItem(networkId, id, { source: extractProgram(text) })
    },
  )
    .then((text) => {
      const source = extractProgram(text)
      useExploreStore.getState().updateItem(
        networkId,
        id,
        source === ''
          ? {
              source,
              status: 'error',
              // Typically a reasoning model that spent its token cap thinking
              error:
                'The model returned no program. Try again, or a different model.',
            }
          : { source, status: 'done' },
      )
    })
    .catch((e: unknown) => {
      if (controller.signal.aborted) return
      const message = e instanceof Error ? e.message : String(e)
      logUi.warn('[Explore] generation failed', message)
      useExploreStore
        .getState()
        .updateItem(networkId, id, { status: 'error', error: message })
    })
    .finally(() => {
      inFlight.delete(id)
    })
  return id
}

/** Remove a card, cancelling its request if it is still streaming. */
export const removeItem = (networkId: IdType, id: string): void => {
  inFlight.get(id)?.abort()
  inFlight.delete(id)
  useExploreStore.getState().removeItem(networkId, id)
}
