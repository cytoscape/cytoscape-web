import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useWorkspaceStore } from '../../data/hooks/stores/WorkspaceStore'
import {
  DESKTOP_PERMISSION_NOTICE_STORAGE_KEY,
  markDesktopPermissionNoticeSeen,
  useCytoscapeDesktopPermissionNotice,
} from '../../data/hooks/useCytoscapeDesktopPermissionNotice'
import { OpenInCytoscapeButton } from '../FloatingToolBar/OpenInCytoscapeButton'
import { getRowActionStates } from '../SummaryPanel/networkRowActions'
import { OpenNetworkInCytoscapeMenuItem } from '../ToolBar/DataMenu/OpenNetworkInCytoscapeMenuItem'
import {
  FeatureAvailabilityProvider,
  useFeatureAvailability,
} from './FeatureAvailabilityProvider'
import { useFeatureAvailabilityPolling } from './useFeatureAvailabilityPolling'

const CYTOSCAPE_ENDPOINT = 'http://127.0.0.1:1234/v1/version'
const ACTION_TOOLTIP =
  'Open a copy of the current network in Cytoscape Desktop.'
const UNAVAILABLE_TOOLTIP =
  'To use this feature, you need Cytoscape running 3.8.0 or higher on your machine (default port 1234).'
const SAFARI_TOOLTIP = 'This feature is not available in Safari.'

const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
const SAFARI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'

const openNetworkInCytoscapeMock = vi.fn()

vi.mock('../../data/hooks/useOpenInCytoscapeDesktop', () => ({
  useOpenNetworkInCytoscape: () => openNetworkInCytoscapeMock,
}))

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

describe('FeatureAvailability', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  const originalCurrentNetworkId =
    useWorkspaceStore.getState().workspace.currentNetworkId

  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    setUserAgent(CHROME_UA)
    openNetworkInCytoscapeMock.mockReset()
    fetchMock = vi.fn().mockResolvedValue({ ok: true })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    restoreUserAgent()
    useWorkspaceStore.setState((state) => ({
      ...state,
      workspace: {
        ...state.workspace,
        currentNetworkId: originalCurrentNetworkId,
      },
    }))
  })

  describe('useFeatureAvailabilityPolling', () => {
    it('issues zero fetches before Continue (even after >15s) and after Cancel', async () => {
      const { result } = renderHook(() => ({
        availability: useFeatureAvailabilityPolling(),
        notice: useCytoscapeDesktopPermissionNotice(),
      }))

      expect(result.current.availability).toEqual({
        isCyDeskAvailable: null,
        isSafari: false,
      })
      expect(fetchMock).not.toHaveBeenCalled()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000)
      })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(result.current.availability.isCyDeskAvailable).toBeNull()

      act(() => result.current.notice.run(vi.fn()))
      expect(result.current.notice.open).toBe(true)
      act(() => result.current.notice.onCancel())
      expect(result.current.notice.open).toBe(false)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000)
      })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(result.current.availability.isCyDeskAvailable).toBeNull()
    })

    it('probes immediately after Continue, polls every 5s, updates state, and aborts/cleans up on unmount', async () => {
      const signals: AbortSignal[] = []
      fetchMock
        .mockImplementationOnce(
          (_url: string, init?: { signal?: AbortSignal }) => {
            if (init?.signal) signals.push(init.signal)
            return Promise.resolve({ ok: true })
          },
        )
        .mockImplementationOnce(
          (_url: string, init?: { signal?: AbortSignal }) => {
            if (init?.signal) signals.push(init.signal)
            return Promise.resolve({ ok: false })
          },
        )
        .mockImplementationOnce(
          (_url: string, init?: { signal?: AbortSignal }) => {
            if (init?.signal) signals.push(init.signal)
            return Promise.reject(new Error('Network error'))
          },
        )
        .mockImplementationOnce(
          (_url: string, init?: { signal?: AbortSignal }) => {
            if (init?.signal) signals.push(init.signal)
            return Promise.resolve({ ok: true })
          },
        )

      const { result, unmount } = renderHook(() =>
        useFeatureAvailabilityPolling(),
      )

      expect(fetchMock).not.toHaveBeenCalled()
      expect(result.current.isCyDeskAvailable).toBeNull()

      await act(async () => {
        markDesktopPermissionNoticeSeen()
      })

      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(
        CYTOSCAPE_ENDPOINT,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      )
      expect(result.current.isCyDeskAvailable).toBe(true)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000)
      })
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(result.current.isCyDeskAvailable).toBe(false)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000)
      })
      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(result.current.isCyDeskAvailable).toBe(false)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000)
      })
      expect(fetchMock).toHaveBeenCalledTimes(4)
      expect(result.current.isCyDeskAvailable).toBe(true)

      expect(signals[0].aborted).toBe(false)
      unmount()
      expect(signals[0].aborted).toBe(true)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000)
      })
      expect(fetchMock).toHaveBeenCalledTimes(4)
    })

    it('probes immediately on mount and polls every 5s for returning users', async () => {
      localStorage.setItem(DESKTOP_PERMISSION_NOTICE_STORAGE_KEY, 'true')
      fetchMock.mockResolvedValue({ ok: true })

      const { result } = renderHook(() => useFeatureAvailabilityPolling())

      await act(async () => {
        await Promise.resolve()
      })

      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(
        CYTOSCAPE_ENDPOINT,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      )
      expect(result.current.isCyDeskAvailable).toBe(true)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000)
      })
      expect(fetchMock).toHaveBeenCalledTimes(2)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000)
      })
      expect(fetchMock).toHaveBeenCalledTimes(3)
    })

    it('marks Safari unavailable with zero fetches before or after notice acceptance', async () => {
      setUserAgent(SAFARI_UA)

      const { result } = renderHook(() => useFeatureAvailability(), {
        wrapper: FeatureAvailabilityProvider,
      })

      expect(result.current.state).toEqual({
        isSafari: true,
        isCyDeskAvailable: false,
      })
      expect(result.current.tooltip).toBe(SAFARI_TOOLTIP)
      expect(fetchMock).not.toHaveBeenCalled()

      await act(async () => {
        markDesktopPermissionNoticeSeen()
        await vi.advanceTimersByTimeAsync(15_000)
      })

      expect(fetchMock).not.toHaveBeenCalled()
      expect(result.current.state).toEqual({
        isSafari: true,
        isCyDeskAvailable: false,
      })
      expect(result.current.tooltip).toBe(SAFARI_TOOLTIP)
    })

    it('skips fetches on Safari even when notice was already seen', async () => {
      setUserAgent(SAFARI_UA)
      localStorage.setItem(DESKTOP_PERMISSION_NOTICE_STORAGE_KEY, 'true')

      const { result } = renderHook(() => useFeatureAvailability(), {
        wrapper: FeatureAvailabilityProvider,
      })

      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000)
      })

      expect(fetchMock).not.toHaveBeenCalled()
      expect(result.current.state).toEqual({
        isSafari: true,
        isCyDeskAvailable: false,
      })
      expect(result.current.tooltip).toBe(SAFARI_TOOLTIP)
    })
  })

  describe('Desktop entry points', () => {
    it('keeps OpenInCytoscapeButton clickable pre-consent, defers fetch until Continue, and disables when unavailable', async () => {
      fetchMock.mockRejectedValue(new Error('Connection refused'))

      render(
        <FeatureAvailabilityProvider>
          <OpenInCytoscapeButton />
        </FeatureAvailabilityProvider>,
      )

      const button = screen.getByTestId(
        'open-in-cytoscape-button',
      ) as HTMLButtonElement
      expect(button.disabled).toBe(false)
      expect(button.parentElement?.getAttribute('aria-label')).toBe(
        ACTION_TOOLTIP,
      )
      expect(fetchMock).not.toHaveBeenCalled()

      fireEvent.click(button)
      expect(
        screen.getByTestId('cytoscape-desktop-permission-dialog'),
      ).toBeTruthy()
      expect(fetchMock).not.toHaveBeenCalled()

      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_000)
      })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(button.disabled).toBe(false)

      fireEvent.click(button)
      await act(async () => {
        fireEvent.click(
          screen.getByTestId('cytoscape-desktop-permission-continue'),
        )
      })

      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(openNetworkInCytoscapeMock).toHaveBeenCalledTimes(1)
      expect(button.disabled).toBe(true)
      expect(button.parentElement?.getAttribute('aria-label')).toBe(
        UNAVAILABLE_TOOLTIP,
      )
    })

    it('keeps OpenNetworkInCytoscapeMenuItem clickable pre-consent and disables when Desktop is unavailable', async () => {
      useWorkspaceStore.setState((state) => ({
        ...state,
        workspace: { ...state.workspace, currentNetworkId: 'net-1' },
      }))
      fetchMock.mockResolvedValue({ ok: false })
      const onClick = vi.fn()

      render(
        <FeatureAvailabilityProvider>
          <OpenNetworkInCytoscapeMenuItem onClick={onClick} />
        </FeatureAvailabilityProvider>,
      )

      const labelEl = screen.getByText('Open Network in Cytoscape Desktop')
      const itemEl = labelEl.parentElement as HTMLElement
      const tooltipSpan = itemEl.parentElement as HTMLElement

      expect(itemEl.getAttribute('aria-disabled')).toBeNull()
      expect(tooltipSpan.getAttribute('aria-label')).toBe(ACTION_TOOLTIP)

      fireEvent.click(itemEl)
      expect(onClick).toHaveBeenCalledTimes(1)

      await act(async () => {
        markDesktopPermissionNoticeSeen()
      })

      expect(itemEl.getAttribute('aria-disabled')).toBe('true')
      expect(tooltipSpan.getAttribute('aria-label')).toBe(UNAVAILABLE_TOOLTIP)

      fireEvent.click(itemEl)
      expect(onClick).toHaveBeenCalledTimes(1)
    })

    it('keeps NetworkPropertyPanel row action clickable pre-consent and disables with matching hint when unavailable or on Safari', async () => {
      fetchMock.mockResolvedValue({ ok: false })

      const { result, unmount } = renderHook(() => useFeatureAvailability(), {
        wrapper: FeatureAvailabilityProvider,
      })

      // Mirrors NetworkPropertyPanel.tsx wiring into getRowActionStates.
      const preConsent = getRowActionStates({
        isCurrentNetwork: true,
        isNdex: true,
        isCyDeskAvailable: result.current.state.isCyDeskAvailable !== false,
        cyDeskHint: result.current.tooltip,
      })
      expect(result.current.state.isCyDeskAvailable).toBeNull()
      expect(result.current.tooltip).toBe(ACTION_TOOLTIP)
      expect(preConsent.openInCytoscape).toEqual({
        hint: undefined,
        disabled: false,
      })

      await act(async () => {
        markDesktopPermissionNoticeSeen()
      })

      const unavailable = getRowActionStates({
        isCurrentNetwork: true,
        isNdex: true,
        isCyDeskAvailable: result.current.state.isCyDeskAvailable !== false,
        cyDeskHint: result.current.tooltip,
      })
      expect(result.current.state.isCyDeskAvailable).toBe(false)
      expect(unavailable.openInCytoscape).toEqual({
        hint: UNAVAILABLE_TOOLTIP,
        disabled: true,
      })
      unmount()

      setUserAgent(SAFARI_UA)
      const safariHook = renderHook(() => useFeatureAvailability(), {
        wrapper: FeatureAvailabilityProvider,
      })
      const safariAction = getRowActionStates({
        isCurrentNetwork: true,
        isNdex: true,
        isCyDeskAvailable:
          safariHook.result.current.state.isCyDeskAvailable !== false,
        cyDeskHint: safariHook.result.current.tooltip,
      })
      expect(safariAction.openInCytoscape).toEqual({
        hint: SAFARI_TOOLTIP,
        disabled: true,
      })
    })
  })
})
