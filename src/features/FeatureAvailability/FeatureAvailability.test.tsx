import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  DESKTOP_PERMISSION_NOTICE_STORAGE_KEY,
  markDesktopPermissionNoticeSeen,
  useCytoscapeDesktopPermissionNotice,
} from '../../data/hooks/useCytoscapeDesktopPermissionNotice'
import {
  FeatureAvailabilityProvider,
  useFeatureAvailability,
} from './FeatureAvailabilityProvider'
import { useFeatureAvailabilityPolling } from './useFeatureAvailabilityPolling'

const CYTOSCAPE_ENDPOINT = 'http://127.0.0.1:1234/v1/version'
const SAFARI_TOOLTIP = 'This feature is not available in Safari.'

const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
const SAFARI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'

const originalUserAgentDescriptor = Object.getOwnPropertyDescriptor(
  window.navigator,
  'userAgent',
)

const setUserAgent = (ua: string): void => {
  Object.defineProperty(window.navigator, 'userAgent', {
    value: ua,
    configurable: true,
  })
}

const restoreUserAgent = (): void => {
  if (originalUserAgentDescriptor) {
    Object.defineProperty(
      window.navigator,
      'userAgent',
      originalUserAgentDescriptor,
    )
  }
}

describe('useFeatureAvailabilityPolling', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    setUserAgent(CHROME_UA)
    fetchMock = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    restoreUserAgent()
  })

  it('starts polling when another tab accepts the notice', async () => {
    renderHook(() => useFeatureAvailabilityPolling())
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(fetchMock).not.toHaveBeenCalled()

    await act(async () => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: DESKTOP_PERMISSION_NOTICE_STORAGE_KEY,
          newValue: 'true',
        }),
      )
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('waits for Continue when localStorage is unavailable', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    // Fresh modules so the in-memory fallback starts unset.
    vi.resetModules()
    const notice = await import(
      '../../data/hooks/useCytoscapeDesktopPermissionNotice'
    )
    const polling = await import('./useFeatureAvailabilityPolling')
    const { result } = renderHook(() => ({
      availability: polling.useFeatureAvailabilityPolling(),
      notice: notice.useCytoscapeDesktopPermissionNotice(),
    }))

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(fetchMock).not.toHaveBeenCalled()

    act(() => result.current.notice.run(vi.fn()))
    expect(result.current.notice.open).toBe(true)
    await act(async () => {
      result.current.notice.onConfirm()
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('waits for Continue, then probes immediately and polls every 5s', async () => {
    const { result } = renderHook(() => ({
      availability: useFeatureAvailabilityPolling(),
      notice: useCytoscapeDesktopPermissionNotice(),
    }))

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.current.availability.isCyDeskAvailable).toBeNull()

    act(() => result.current.notice.run(vi.fn()))
    await act(async () => {
      result.current.notice.onConfirm()
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(
      CYTOSCAPE_ENDPOINT,
      expect.anything(),
    )
    expect(result.current.availability.isCyDeskAvailable).toBe(true)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000)
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('marks Safari unavailable and never fetches, even once the notice is seen', async () => {
    setUserAgent(SAFARI_UA)

    const first = renderHook(() => useFeatureAvailability(), {
      wrapper: FeatureAvailabilityProvider,
    })
    expect(first.result.current.state).toEqual({
      isSafari: true,
      isCyDeskAvailable: false,
    })
    expect(first.result.current.tooltip).toBe(SAFARI_TOOLTIP)

    await act(async () => {
      markDesktopPermissionNoticeSeen()
      await vi.advanceTimersByTimeAsync(15_000)
    })
    first.unmount()

    const second = renderHook(() => useFeatureAvailability(), {
      wrapper: FeatureAvailabilityProvider,
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(second.result.current.state).toEqual({
      isSafari: true,
      isCyDeskAvailable: false,
    })
  })
})
