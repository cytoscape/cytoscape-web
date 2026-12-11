import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAnnotationStore } from '@/data/hooks/stores/AnnotationStore'
import { useUiStateStore } from '@/data/hooks/stores/UiStateStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import type { Annotation } from '@/models/AnnotationModel'
import {
  annotationClipboardShortcut,
  useAnnotationClipboardShortcuts,
} from './useAnnotationClipboardShortcuts'

const copySelectedAnnotations = vi.fn()
const cutSelectedAnnotations = vi.fn()
const pasteAnnotations = vi.fn()

vi.mock('@/data/edit/annotationEdits', () => ({
  copySelectedAnnotations: (networkId: string) =>
    copySelectedAnnotations(networkId),
  cutSelectedAnnotations: (networkId: string) =>
    cutSelectedAnnotations(networkId),
  pasteAnnotations: (networkId: string) => pasteAnnotations(networkId),
}))

const keydown = (init: KeyboardEventInit): KeyboardEvent =>
  new KeyboardEvent('keydown', { cancelable: true, ...init })

describe('annotationClipboardShortcut', () => {
  it('is Ctrl or ⌘ with C, X or V', () => {
    expect(
      annotationClipboardShortcut(keydown({ key: 'c', metaKey: true })),
    ).toBe('copy')
    expect(
      annotationClipboardShortcut(keydown({ key: 'x', ctrlKey: true })),
    ).toBe('cut')
    expect(
      annotationClipboardShortcut(keydown({ key: 'V', ctrlKey: true })),
    ).toBe('paste')
  })

  it('rejects other keys and modifiers', () => {
    const cases: KeyboardEventInit[] = [
      { key: 'c' },
      { key: 'a', metaKey: true },
      { key: 'c', metaKey: true, ctrlKey: true },
      { key: 'v', metaKey: true, shiftKey: true },
      { key: 'x', ctrlKey: true, altKey: true },
    ]
    cases.forEach((init) =>
      expect(annotationClipboardShortcut(keydown(init))).toBeUndefined(),
    )
  })

  it('ignores a keydown with no key', () => {
    const event = new Event('keydown') as KeyboardEvent
    expect(annotationClipboardShortcut(event)).toBeUndefined()
  })
})

describe('useAnnotationClipboardShortcuts', () => {
  const NET = 'net_1'
  const UUID = '6723bbfb-39e1-49b5-83a3-b31b33426b53'

  const press = (init: KeyboardEventInit) => {
    const event = keydown(init)
    window.dispatchEvent(event)
    return event
  }
  const copy = { key: 'c', metaKey: true }
  const cut = { key: 'x', ctrlKey: true }
  const paste = { key: 'v', metaKey: true }

  const select = (uuids: string[]) =>
    useAnnotationStore.getState().setSelected(NET, uuids)

  beforeEach(() => {
    ;[
      copySelectedAnnotations,
      cutSelectedAnnotations,
      pasteAnnotations,
    ].forEach((fn) => {
      fn.mockReset()
      fn.mockReturnValue(true)
    })
    useWorkspaceStore.setState((state) => {
      state.workspace.currentNetworkId = NET
    })
    useUiStateStore.setState((state) => {
      state.ui.activeNetworkView = ''
    })
    select([])
    useAnnotationStore.getState().setClipboard(undefined)
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('copies and cuts the selection and keeps the key from the browser', () => {
    const { unmount } = renderHook(() => useAnnotationClipboardShortcuts())
    select([UUID])

    expect(press(copy).defaultPrevented).toBe(true)
    expect(copySelectedAnnotations).toHaveBeenCalledWith(NET)
    expect(press(cut).defaultPrevented).toBe(true)
    expect(cutSelectedAnnotations).toHaveBeenCalledWith(NET)

    unmount()
    press(copy)
    expect(copySelectedAnnotations).toHaveBeenCalledTimes(1)
  })

  it('passes every key through with no annotation selected or copied', () => {
    renderHook(() => useAnnotationClipboardShortcuts())
    expect(press(copy).defaultPrevented).toBe(false)
    expect(press(cut).defaultPrevented).toBe(false)
    expect(press(paste).defaultPrevented).toBe(false)
    expect(copySelectedAnnotations).not.toHaveBeenCalled()
    expect(cutSelectedAnnotations).not.toHaveBeenCalled()
    expect(pasteAnnotations).not.toHaveBeenCalled()
  })

  it('pastes once annotations are copied, with nothing selected', () => {
    renderHook(() => useAnnotationClipboardShortcuts())
    useAnnotationStore.getState().setClipboard({
      annotations: [{ uuid: UUID } as Annotation],
      selected: [UUID],
      pastes: {},
    })
    expect(press(paste).defaultPrevented).toBe(true)
    expect(pasteAnnotations).toHaveBeenCalledWith(NET)
    // A held key's repeats paste nothing more
    expect(press({ ...paste, repeat: true }).defaultPrevented).toBe(true)
    expect(pasteAnnotations).toHaveBeenCalledTimes(1)
  })

  it('stays out of text fields, the table browser, menus and modals', () => {
    renderHook(() => useAnnotationClipboardShortcuts())
    select([UUID])
    ;[
      '<input id="x" />',
      '<textarea id="x"></textarea>',
      // The table browser's grid
      '<div id="x" tabindex="0"></div>',
      '<div role="menu"><div id="x" role="menuitem" tabindex="0"></div></div>',
    ].forEach((html) => {
      document.body.innerHTML = html
      document.getElementById('x')!.focus()
      expect(press(copy).defaultPrevented).toBe(false)
    })

    document.body.innerHTML = '<div class="MuiModal-root"></div>'
    expect(press(copy).defaultPrevented).toBe(false)
    expect(copySelectedAnnotations).not.toHaveBeenCalled()
  })

  it('ignores a composing key and a Hierarchy subnetwork view', () => {
    renderHook(() => useAnnotationClipboardShortcuts())
    select([UUID])
    expect(press({ ...copy, isComposing: true }).defaultPrevented).toBe(false)
    useUiStateStore.setState((state) => {
      state.ui.activeNetworkView = `${NET}_subsystem`
    })
    expect(press(copy).defaultPrevented).toBe(false)
    expect(copySelectedAnnotations).not.toHaveBeenCalled()
  })

  it('acts while the focus is inside the network renderer', () => {
    renderHook(() => useAnnotationClipboardShortcuts())
    select([UUID])
    document.body.innerHTML =
      '<div data-testid="cyjs-renderer"><div id="x" tabindex="0"></div></div>'
    document.getElementById('x')!.focus()
    expect(press(copy).defaultPrevented).toBe(true)
  })
})
