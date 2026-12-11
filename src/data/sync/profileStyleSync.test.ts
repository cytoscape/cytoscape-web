import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useSharedStyleStore } from '@/data/hooks/stores/SharedStyleStore'
import { getStoredStyle } from '@/data/db'
import {
  readProfileStyles,
  putProfileStyle,
  deleteProfileStyle,
} from '@/data/db/profileDb'
import { subscribeToProfileStyleChanges } from '@/data/db/profileStyleChannel'
import {
  FALLBACK_STYLE_ID,
  SharedStyle,
  VisualPropertyName,
} from '@/models/VisualStyleModel'
import {
  createBuiltinStyles,
  getBuiltinStyle,
} from '@/models/VisualStyleModel/impl/sharedStyleImpl'
import * as VisualStyleImpl from '@/models/VisualStyleModel/impl/visualStyleImpl'
import {
  markCrossTabSyncReady,
  resetCrossTabSyncGateForTesting,
} from './crossTabSyncGate'
import { startProfileStyleSync } from './profileStyleSync'

vi.mock(import('@/data/db'), async (importOriginal) => ({
  ...(await importOriginal()),
  getStoredStyle: vi.fn(),
}))
vi.mock('@/data/db/profileDb', () => ({
  PROFILE_DB_NAME: 'cyweb-profile-db',
  readProfileStyle: vi.fn(),
  readProfileStyles: vi.fn(),
  putProfileStyle: vi.fn(() => Promise.resolve()),
  deleteProfileStyle: vi.fn(() => Promise.resolve()),
}))
vi.mock('@/data/db/profileStyleChannel', () => ({
  subscribeToProfileStyleChanges: vi.fn(() => () => {}),
  announceProfileStyleChange: vi.fn(),
}))

const BG = VisualPropertyName.NodeBackgroundColor

const edited = (color: string, id = FALLBACK_STYLE_ID): SharedStyle => {
  const preset = getBuiltinStyle(id)!
  return {
    ...preset,
    visualStyle: VisualStyleImpl.setDefault(preset.visualStyle, BG, color),
  }
}

const colorOf = (id = FALLBACK_STYLE_ID) =>
  useSharedStyleStore.getState().styles[id].visualStyle[BG].defaultValue

/** The listener the sync handed to the channel. */
const peerChange = (styleId: string): void => {
  const onChange = vi.mocked(subscribeToProfileStyleChanges).mock.calls[0][0]
  onChange(styleId)
}

const setVisibility = (state: DocumentVisibilityState): void => {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

let stop: () => void = () => {}

beforeEach(() => {
  vi.clearAllMocks()
  resetCrossTabSyncGateForTesting()
  useSharedStyleStore.setState({
    styles: Object.fromEntries(createBuiltinStyles().map((s) => [s.id, s])),
    bindings: {},
    visualStyles: {},
    initialized: true,
  })
  act(() => {
    useSharedStyleStore.getState().bindNetworkStyle('net-1')
  })
  vi.mocked(putProfileStyle).mockClear()
  vi.mocked(deleteProfileStyle).mockClear()
})

afterEach(() => {
  stop()
  setVisibility('visible')
})

describe('profile style sync', () => {
  it('applies a peer’s edited preset to the networks using it, without writing', async () => {
    markCrossTabSyncReady()
    stop = startProfileStyleSync()
    vi.mocked(getStoredStyle).mockResolvedValueOnce(edited('#123456'))

    peerChange(FALLBACK_STYLE_ID)
    await flush()

    expect(getStoredStyle).toHaveBeenCalledWith(FALLBACK_STYLE_ID, {
      strict: true,
    })
    expect(colorOf()).toBe('#123456')
    expect(
      useSharedStyleStore.getState().visualStyles['net-1'][BG].defaultValue,
    ).toBe('#123456')
    expect(putProfileStyle).not.toHaveBeenCalled()
    expect(deleteProfileStyle).not.toHaveBeenCalled()
  })

  it('resets a preset whose row a peer deleted', async () => {
    markCrossTabSyncReady()
    stop = startProfileStyleSync()
    const original = colorOf()
    act(() => {
      useSharedStyleStore.getState().setDefault('net-1', BG, '#ABCDEF')
    })
    vi.mocked(putProfileStyle).mockClear()
    vi.mocked(getStoredStyle).mockResolvedValueOnce(undefined)

    peerChange(FALLBACK_STYLE_ID)
    await flush()

    expect(colorOf()).toBe(original)
    expect(deleteProfileStyle).not.toHaveBeenCalled()
  })

  it('changes nothing when the row cannot be read', async () => {
    markCrossTabSyncReady()
    stop = startProfileStyleSync()
    vi.mocked(getStoredStyle).mockRejectedValueOnce(new Error('unavailable'))
    const before = colorOf()

    peerChange(FALLBACK_STYLE_ID)
    await flush()

    expect(colorOf()).toBe(before)
  })

  // Review on #1077: a row read before this tab edited the preset is older
  // than the edit, which this tab has written over it
  it('does not apply a row read before a local edit of that preset', async () => {
    markCrossTabSyncReady()
    stop = startProfileStyleSync()
    let finishRead: (style: SharedStyle) => void = () => {}
    vi.mocked(getStoredStyle).mockReturnValueOnce(
      new Promise((resolve) => {
        finishRead = resolve
      }),
    )

    peerChange(FALLBACK_STYLE_ID)
    act(() => {
      useSharedStyleStore.getState().setDefault('net-1', BG, '#ABCDEF')
    })
    finishRead(edited('#123456'))
    await flush()

    expect(colorOf()).toBe('#ABCDEF')
  })

  // Review on #1077: two reads in flight at once both saw the same entry, so
  // applying the older one made the newer one look stale and dropped it
  it('applies the latest row when notifications overlap', async () => {
    markCrossTabSyncReady()
    stop = startProfileStyleSync()
    const reads: Array<(style: SharedStyle) => void> = []
    vi.mocked(getStoredStyle).mockImplementation(
      () =>
        new Promise((resolve) => {
          reads.push(resolve)
        }),
    )

    peerChange(FALLBACK_STYLE_ID)
    await flush()
    // The first read is in flight; the second waits for it
    peerChange(FALLBACK_STYLE_ID)
    await flush()
    expect(reads).toHaveLength(1)

    reads[0](edited('#111111'))
    await flush()
    expect(colorOf()).toBe('#111111')
    expect(reads).toHaveLength(2)

    reads[1](edited('#222222'))
    await flush()
    expect(colorOf()).toBe('#222222')
  })

  it('reads a preset once for notifications that pile up while it waits', async () => {
    markCrossTabSyncReady()
    stop = startProfileStyleSync()
    const reads: Array<(style: SharedStyle) => void> = []
    vi.mocked(getStoredStyle).mockImplementation(
      () =>
        new Promise((resolve) => {
          reads.push(resolve)
        }),
    )

    peerChange(FALLBACK_STYLE_ID)
    await flush()
    peerChange(FALLBACK_STYLE_ID)
    peerChange(FALLBACK_STYLE_ID)
    peerChange(FALLBACK_STYLE_ID)
    reads[0](edited('#111111'))
    await flush()
    reads[1]?.(edited('#333333'))
    await flush()

    expect(reads).toHaveLength(2)
    expect(colorOf()).toBe('#333333')
  })

  // Boot has not read the stored styles yet: a change applied now would be
  // overwritten, or overwrite them
  it('holds peer changes until the tab is ready for sync', async () => {
    stop = startProfileStyleSync()
    vi.mocked(getStoredStyle).mockResolvedValue(edited('#123456'))

    peerChange(FALLBACK_STYLE_ID)
    peerChange(FALLBACK_STYLE_ID)
    await flush()
    expect(getStoredStyle).not.toHaveBeenCalled()

    markCrossTabSyncReady()
    await flush()

    expect(getStoredStyle).toHaveBeenCalledTimes(1)
    expect(colorOf()).toBe('#123456')
  })

  // BroadcastChannel has no replay: a tab frozen while a peer wrote missed it
  describe('when the tab is shown again', () => {
    it('applies presets that changed and resets ones whose row is gone', async () => {
      markCrossTabSyncReady()
      stop = startProfileStyleSync()
      const darkOriginal = colorOf('preset-dark')
      act(() => {
        useSharedStyleStore.getState().assignStyle('net-1', 'preset-dark')
        useSharedStyleStore.getState().setDefault('net-1', BG, '#ABCDEF')
      })
      // The local edit's own write runs once its style write lock is free
      await flush()
      vi.mocked(putProfileStyle).mockClear()
      vi.mocked(readProfileStyles).mockResolvedValueOnce([edited('#123456')])

      setVisibility('hidden')
      setVisibility('visible')
      await flush()

      expect(colorOf()).toBe('#123456')
      expect(colorOf('preset-dark')).toBe(darkOriginal)
      expect(putProfileStyle).not.toHaveBeenCalled()
      expect(deleteProfileStyle).not.toHaveBeenCalled()
    })

    it('does not apply a row read before a local edit of that preset', async () => {
      markCrossTabSyncReady()
      stop = startProfileStyleSync()
      let finishRead: (styles: SharedStyle[]) => void = () => {}
      vi.mocked(readProfileStyles).mockReturnValueOnce(
        new Promise((resolve) => {
          finishRead = resolve
        }),
      )

      setVisibility('visible')
      act(() => {
        useSharedStyleStore.getState().setDefault('net-1', BG, '#ABCDEF')
      })
      finishRead([edited('#123456')])
      await flush()

      expect(colorOf()).toBe('#ABCDEF')
    })

    it('reads nothing when the tab is hidden, or not yet ready', async () => {
      stop = startProfileStyleSync()

      setVisibility('visible')
      await flush()
      markCrossTabSyncReady()
      setVisibility('hidden')
      await flush()

      expect(readProfileStyles).not.toHaveBeenCalled()
    })
  })

  // #1070: favorites are profile styles too
  describe('favorites', () => {
    const favorite = (
      id: string,
      color: string,
      extra: Partial<SharedStyle> = {},
    ): SharedStyle => ({
      id,
      name: `Favorite ${id}`,
      kind: 'workspace',
      favorite: true,
      createdAt: 5,
      visualStyle: edited(color).visualStyle,
      ...extra,
    })
    const styleOf = (id: string) =>
      Object.prototype.hasOwnProperty.call(
        useSharedStyleStore.getState().styles,
        id,
      )
        ? useSharedStyleStore.getState().styles[id]
        : undefined

    beforeEach(() => {
      markCrossTabSyncReady()
      stop = startProfileStyleSync()
    })

    it('adds a favorite another tab made', async () => {
      vi.mocked(getStoredStyle).mockResolvedValueOnce(favorite('f1', '#123456'))

      peerChange('f1')
      await flush()

      expect(styleOf('f1')).toEqual(
        expect.objectContaining({ favorite: true, name: 'Favorite f1' }),
      )
    })

    it('unmarks a favorite another tab removed from favorites', async () => {
      act(() => {
        useSharedStyleStore
          .getState()
          .applyStoredStyle('f1', favorite('f1', '#123456'))
      })
      vi.mocked(getStoredStyle).mockResolvedValueOnce(
        favorite('f1', '#123456', { favorite: undefined }),
      )

      peerChange('f1')
      await flush()

      expect(styleOf('f1')?.favorite).toBeFalsy()
    })

    it('deletes a favorite another tab deleted, moving its networks to Minimal', async () => {
      act(() => {
        useSharedStyleStore
          .getState()
          .applyStoredStyle('f1', favorite('f1', '#123456'))
        useSharedStyleStore.getState().assignStyle('net-1', 'f1')
      })
      vi.mocked(getStoredStyle).mockResolvedValueOnce(undefined)

      peerChange('f1')
      await flush()

      expect(styleOf('f1')).toBeUndefined()
      expect(useSharedStyleStore.getState().bindings['net-1'].styleId).toBe(
        FALLBACK_STYLE_ID,
      )
    })

    it('catches up on favorites when the tab is shown again', async () => {
      act(() => {
        useSharedStyleStore
          .getState()
          .applyStoredStyle('gone', favorite('gone', '#000000'))
      })
      vi.mocked(readProfileStyles).mockResolvedValueOnce([
        favorite('new', '#123456'),
      ])
      // No longer in the profile: read where it is kept now
      vi.mocked(getStoredStyle).mockResolvedValueOnce(
        favorite('gone', '#000000', { favorite: undefined }),
      )

      setVisibility('hidden')
      setVisibility('visible')
      await flush()
      await flush()

      expect(styleOf('new')?.favorite).toBe(true)
      expect(styleOf('gone')?.favorite).toBeFalsy()
      expect(getStoredStyle).toHaveBeenCalledWith('gone', { strict: true })
    })
  })

  it('stops listening once stopped', async () => {
    markCrossTabSyncReady()
    const unsubscribe = vi.fn()
    vi.mocked(subscribeToProfileStyleChanges).mockReturnValueOnce(unsubscribe)
    startProfileStyleSync()()

    setVisibility('visible')
    await flush()

    expect(unsubscribe).toHaveBeenCalled()
    expect(readProfileStyles).not.toHaveBeenCalled()
  })
})
