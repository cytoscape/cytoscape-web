import { MANIFEST_SOURCE_SETTING } from '@/data/db/profileDb'
import type { SnapshotProfileSetting } from '@/data/db/snapshot'
import {
  LLM_QUERY_OPTIONS_SETTING,
  storedLLMQueryOptionsRow,
} from '@/features/LLMQuery/store/llmOptionsPersistence'
import { parseManifestSource } from '@/models/AppModel/impl/installedAppRecord'

/**
 * The browser-level settings that Help › Developer › Export Database Snapshot
 * saves and Import Database Snapshot restores (`profile.settings`).
 *
 * Listed one by one, each with the validator of the feature that owns it, so
 * a setting added to the profile database later is not exported until
 * someone decides it should be. Never secrets: the LLM API keys live in
 * sessionStorage and are not settings, and `storedLLMQueryOptionsRow` keeps
 * only the three option fields of the row.
 *
 * Crash reports and the debug state export pass no list, so they carry no
 * settings: they leave this browser, and a custom LLM endpoint can be an
 * address the user would not send to the crash-report server.
 */
export const SNAPSHOT_PROFILE_SETTINGS: readonly SnapshotProfileSetting[] = [
  { key: LLM_QUERY_OPTIONS_SETTING, parse: storedLLMQueryOptionsRow },
  { key: MANIFEST_SOURCE_SETTING, parse: parseManifestSource },
]
