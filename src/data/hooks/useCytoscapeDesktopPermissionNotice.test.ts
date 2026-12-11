import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DESKTOP_PERMISSION_NOTICE_STORAGE_KEY,
  hasSeenDesktopPermissionNotice,
  markDesktopPermissionNoticeSeen,
  subscribeDesktopPermissionNoticeSeen,
  useCytoscapeDesktopPermissionNotice,
} from './useCytoscapeDesktopPermissionNotice'

describe('useCytoscapeDesktopPermissionNotice (CW-Localhost)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('persists that the notice has been seen', () => {
    expect(hasSeenDesktopPermissionNotice()).toBe(false)
    markDesktopPermissionNoticeSeen()
    expect(hasSeenDesktopPermissionNotice()).toBe(true)
  })

  it('shows the dialog and defers the action on first use', () => {
    const action = vi.fn()
    const { result } = renderHook(() => useCytoscapeDesktopPermissionNotice())

    act(() => result.current.run(action))

    // Dialog is shown and the action is deferred until confirmed.
    expect(result.current.open).toBe(true)
    expect(action).not.toHaveBeenCalled()

    act(() => result.current.onConfirm())

    expect(action).toHaveBeenCalledTimes(1)
    expect(result.current.open).toBe(false)
    expect(hasSeenDesktopPermissionNotice()).toBe(true)
  })

  it('runs the action immediately once the notice has been seen', () => {
    markDesktopPermissionNoticeSeen()
    const action = vi.fn()
    const { result } = renderHook(() => useCytoscapeDesktopPermissionNotice())

    act(() => result.current.run(action))

    expect(action).toHaveBeenCalledTimes(1)
    expect(result.current.open).toBe(false)
  })

  it('does not run the action when cancelled', () => {
    const action = vi.fn()
    const { result } = renderHook(() => useCytoscapeDesktopPermissionNotice())

    act(() => result.current.run(action))
    act(() => result.current.onCancel())

    expect(action).not.toHaveBeenCalled()
    expect(result.current.open).toBe(false)
    // Cancelling does not mark the notice as seen, so it shows again next time.
    expect(hasSeenDesktopPermissionNotice()).toBe(false)
  })

  describe('subscribeDesktopPermissionNoticeSeen', () => {
    it('fires once on unseen -> seen and ignores repeat calls', () => {
      const listener = vi.fn()
      const unsubscribe = subscribeDesktopPermissionNoticeSeen(listener)

      markDesktopPermissionNoticeSeen()
      markDesktopPermissionNoticeSeen()

      expect(listener).toHaveBeenCalledTimes(1)
      unsubscribe()
    })

    it('stops firing after unsubscribe', () => {
      const listener = vi.fn()
      const unsubscribe = subscribeDesktopPermissionNoticeSeen(listener)
      unsubscribe()

      markDesktopPermissionNoticeSeen()

      expect(listener).not.toHaveBeenCalled()
    })

    it('fires when another tab marks the notice seen', () => {
      const listener = vi.fn()
      const unsubscribe = subscribeDesktopPermissionNoticeSeen(listener)

      window.dispatchEvent(
        new StorageEvent('storage', {
          key: DESKTOP_PERMISSION_NOTICE_STORAGE_KEY,
          newValue: 'true',
        }),
      )
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'otherKey', newValue: 'true' }),
      )

      expect(listener).toHaveBeenCalledTimes(1)

      unsubscribe()
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: DESKTOP_PERMISSION_NOTICE_STORAGE_KEY,
          newValue: 'true',
        }),
      )
      expect(listener).toHaveBeenCalledTimes(1)
    })
  })

  describe('when localStorage throws', () => {
    it('shows the notice once and notifies listeners on confirm', async () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('denied')
      })
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('denied')
      })
      // Fresh module so the in-memory fallback starts unset.
      vi.resetModules()
      const notice = await import('./useCytoscapeDesktopPermissionNotice')
      const listener = vi.fn()
      const unsubscribe = notice.subscribeDesktopPermissionNoticeSeen(listener)
      const action = vi.fn()
      const { result } = renderHook(() =>
        notice.useCytoscapeDesktopPermissionNotice(),
      )

      expect(notice.hasSeenDesktopPermissionNotice()).toBe(false)
      act(() => result.current.run(action))
      expect(result.current.open).toBe(true)

      act(() => result.current.onConfirm())

      expect(action).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledTimes(1)
      expect(notice.hasSeenDesktopPermissionNotice()).toBe(true)

      act(() => result.current.run(action))
      expect(action).toHaveBeenCalledTimes(2)
      expect(result.current.open).toBe(false)
      unsubscribe()
    })
  })
})
