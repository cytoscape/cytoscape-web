// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

import { FALLBACK_STYLE_ID } from '../../models/VisualStyleModel'
import { getTabId } from '../tabState/tabId'
import {
  announceProfileStyleChange,
  closeProfileStyleChannel,
  PROFILE_STYLE_CHANNEL,
  PROFILE_STYLE_MESSAGE,
  subscribeToProfileStyleChanges,
} from './profileStyleChannel'

/** Let BroadcastChannel deliver what is in flight. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

const open: BroadcastChannel[] = []
const peerChannel = (): BroadcastChannel => {
  const channel = new BroadcastChannel(PROFILE_STYLE_CHANNEL)
  open.push(channel)
  return channel
}

afterEach(() => {
  open.splice(0).forEach((channel) => channel.close())
  closeProfileStyleChannel()
  vi.restoreAllMocks()
})

describe('profile style channel', () => {
  it('is named after the profile database', () => {
    expect(PROFILE_STYLE_CHANNEL).toBe('cyweb-profile-db:styles')
  })

  it('announces a changed preset with this tab’s id', async () => {
    const received: unknown[] = []
    peerChannel().onmessage = (event) => received.push(event.data)

    announceProfileStyleChange(FALLBACK_STYLE_ID)
    await settle()

    expect(received).toEqual([
      {
        type: PROFILE_STYLE_MESSAGE,
        styleId: FALLBACK_STYLE_ID,
        tabId: getTabId(),
      },
    ])
  })

  it('hands a peer tab’s change to the listener', async () => {
    const onChange = vi.fn()
    const unsubscribe = subscribeToProfileStyleChanges(onChange)

    peerChannel().postMessage({
      type: PROFILE_STYLE_MESSAGE,
      styleId: 'preset-dark',
      tabId: 'cyweb-peer',
    })
    await settle()
    unsubscribe()

    expect(onChange).toHaveBeenCalledWith('preset-dark')
  })

  it('ignores this tab’s own announcements', async () => {
    const onChange = vi.fn()
    const unsubscribe = subscribeToProfileStyleChanges(onChange)

    announceProfileStyleChange(FALLBACK_STYLE_ID)
    await settle()
    unsubscribe()

    expect(onChange).not.toHaveBeenCalled()
  })

  // #1070: favorites are announced too, under their own ids
  it('hands on a favorite’s id', async () => {
    const onChange = vi.fn()
    const unsubscribe = subscribeToProfileStyleChanges(onChange)

    peerChannel().postMessage({
      type: PROFILE_STYLE_MESSAGE,
      styleId: 'my-style',
      tabId: 'cyweb-peer',
    })
    await settle()
    unsubscribe()

    expect(onChange).toHaveBeenCalledWith('my-style')
  })

  // Any script on the origin can post on the channel. The message only names
  // a style to read again, and anything else is dropped.
  it('ignores malformed messages and unusable ids', async () => {
    const onChange = vi.fn()
    const unsubscribe = subscribeToProfileStyleChanges(onChange)
    const peer = peerChannel()

    for (const message of [
      null,
      'preset-minimal',
      { type: 'other', styleId: 'preset-dark', tabId: 'cyweb-peer' },
      { type: PROFILE_STYLE_MESSAGE, styleId: 'not ok!', tabId: 'cyweb-peer' },
      { type: PROFILE_STYLE_MESSAGE, styleId: '', tabId: 'cyweb-peer' },
      { type: PROFILE_STYLE_MESSAGE, styleId: '__proto__', tabId: 'x' },
      { type: PROFILE_STYLE_MESSAGE, styleId: 42, tabId: 'cyweb-peer' },
      { type: PROFILE_STYLE_MESSAGE, styleId: 'preset-dark' },
    ]) {
      peer.postMessage(message)
    }
    await settle()
    unsubscribe()

    expect(onChange).not.toHaveBeenCalled()
  })

  it('stops calling the listener once unsubscribed', async () => {
    const onChange = vi.fn()
    subscribeToProfileStyleChanges(onChange)()

    peerChannel().postMessage({
      type: PROFILE_STYLE_MESSAGE,
      styleId: 'preset-dark',
      tabId: 'cyweb-peer',
    })
    await settle()

    expect(onChange).not.toHaveBeenCalled()
  })

  it('does nothing where BroadcastChannel is missing', () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    try {
      expect(() => announceProfileStyleChange(FALLBACK_STYLE_ID)).not.toThrow()
      const unsubscribe = subscribeToProfileStyleChanges(vi.fn())
      expect(() => unsubscribe()).not.toThrow()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
