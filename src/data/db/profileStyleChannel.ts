import { logDb } from '../../debug'
import { IdType } from '../../models/IdType'
import { isReusableStyleId } from '../../models/VisualStyleModel/impl/sharedStyleImpl'
import { getTabId } from '../tabState/tabId'
import { PROFILE_DB_NAME } from './profileDb'

/**
 * Tells the other tabs that a style changed in `cyweb-profile-db`: an edited
 * built-in (preset, #1071) or a favorite (#1070), including one that stopped
 * being a favorite or was deleted.
 *
 * `cyweb-db` changes reach other tabs through dexie-observable (`SyncTabs.tsx`),
 * which the profile database deliberately does not load. Presets moved there,
 * so their changes need a transport of their own: this channel. A message is
 * only a hint naming the style; the receiver reads it again
 * (`src/data/sync/profileStyleSync.ts`). A forged message can therefore make a
 * tab read a row, never change one.
 *
 * BroadcastChannel has no replay: a tab that was frozen while a message was
 * sent misses it. The receiver covers that by reading every profile style
 * again when its tab becomes visible.
 *
 * One channel per profile database (editor, manual, embed), so a scope never
 * hears another's styles.
 */
export const PROFILE_STYLE_CHANNEL = `${PROFILE_DB_NAME}:styles`

export const PROFILE_STYLE_MESSAGE = 'profile-style-changed'

interface ProfileStyleMessage {
  readonly type: typeof PROFILE_STYLE_MESSAGE
  readonly styleId: IdType
  /** The tab that wrote the row; it ignores its own message. */
  readonly tabId: string
}

const isAvailable = (): boolean => typeof BroadcastChannel !== 'undefined'

/** The channel this tab posts on, opened on first use. */
let postChannel: BroadcastChannel | undefined

/**
 * Tell the other tabs that a profile style's row was written or deleted. Call it
 * after the write completes, so a peer that reads the row sees it. Never
 * throws: a tab that cannot announce leaves its peers to catch up when they
 * are next shown.
 */
export const announceProfileStyleChange = (styleId: IdType): void => {
  if (!isAvailable()) {
    return
  }
  try {
    postChannel ??= new BroadcastChannel(PROFILE_STYLE_CHANNEL)
    const message: ProfileStyleMessage = {
      type: PROFILE_STYLE_MESSAGE,
      styleId,
      tabId: getTabId(),
    }
    postChannel.postMessage(message)
  } catch (e) {
    logDb.warn('[profileStyleChannel] Could not announce a style change', e)
  }
}

/**
 * The style a message names, or undefined for anything else: a message from
 * this tab, a malformed one, or an id no style could have
 * (`isReusableStyleId`). The payload is untrusted (any script on the origin
 * can post on the channel).
 */
const styleIdOf = (data: unknown): IdType | undefined => {
  if (typeof data !== 'object' || data === null) {
    return undefined
  }
  const { type, styleId, tabId } = data as Record<string, unknown>
  if (
    type !== PROFILE_STYLE_MESSAGE ||
    typeof styleId !== 'string' ||
    typeof tabId !== 'string' ||
    tabId === getTabId() ||
    !isReusableStyleId(styleId)
  ) {
    return undefined
  }
  return styleId
}

/**
 * Call `onChange` with each profile style another tab changed. Returns the
 * unsubscribe function; without BroadcastChannel it does nothing.
 */
export const subscribeToProfileStyleChanges = (
  onChange: (styleId: IdType) => void,
): (() => void) => {
  if (!isAvailable()) {
    return () => {}
  }
  const channel = new BroadcastChannel(PROFILE_STYLE_CHANNEL)
  channel.onmessage = (event: MessageEvent) => {
    const styleId = styleIdOf(event.data)
    if (styleId !== undefined) {
      onChange(styleId)
    }
  }
  return () => channel.close()
}

/** Close the posting channel (tests, and a page being torn down). */
export const closeProfileStyleChannel = (): void => {
  postChannel?.close()
  postChannel = undefined
}
