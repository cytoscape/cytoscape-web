import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAnnotationStore } from '@/data/hooks/stores/AnnotationStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import {
  annotationReorderShortcut,
  annotationReorderShortcutLabel,
  useAnnotationShortcuts,
} from './useAnnotationShortcuts'

const reorderSelectedAnnotations = vi.fn()

vi.mock('@/data/edit/annotationEdits', () => ({
  reorderSelectedAnnotations: (networkId: string, kind: string) =>
    reorderSelectedAnnotations(networkId, kind),
}))

const keydown = (init: KeyboardEventInit): KeyboardEvent =>
  new KeyboardEvent('keydown', { cancelable: true, ...init })

describe('annotationReorderShortcut', () => {
  it('maps Ctrl/⌘ with ] and [, and Shift for front and back', () => {
    const cases: [KeyboardEventInit, string][] = [
      [{ code: 'BracketRight', key: ']', metaKey: true }, 'forward'],
      [{ code: 'BracketRight', key: ']', ctrlKey: true }, 'forward'],
      [{ code: 'BracketLeft', key: '[', metaKey: true }, 'backward'],
      [{ code: 'BracketLeft', key: '[', ctrlKey: true }, 'backward'],
      // Shift changes `key` ('}' and '{' on a US layout); `code` stays
      [
        { code: 'BracketRight', key: '}', metaKey: true, shiftKey: true },
        'front',
      ],
      [
        { code: 'BracketRight', key: '}', ctrlKey: true, shiftKey: true },
        'front',
      ],
      [
        { code: 'BracketLeft', key: '{', metaKey: true, shiftKey: true },
        'back',
      ],
      [
        { code: 'BracketLeft', key: '{', ctrlKey: true, shiftKey: true },
        'back',
      ],
    ]
    cases.forEach(([init, kind]) =>
      expect(annotationReorderShortcut(keydown(init))).toBe(kind),
    )
  })

  it('rejects other keys and modifiers', () => {
    const cases: KeyboardEventInit[] = [
      { code: 'BracketRight', key: ']' },
      { code: 'BracketLeft', key: '[', shiftKey: true },
      { code: 'BracketRight', key: ']', metaKey: true, ctrlKey: true },
      { code: 'BracketRight', key: ']', metaKey: true, altKey: true },
      { code: 'BracketLeft', key: '[', ctrlKey: true, altKey: true },
      { code: 'KeyA', key: 'a', metaKey: true },
      { key: ']', metaKey: true },
    ]
    cases.forEach((init) =>
      expect(annotationReorderShortcut(keydown(init))).toBeUndefined(),
    )
  })

  it('ignores a keydown with no code', () => {
    const event = new Event('keydown') as KeyboardEvent
    expect(annotationReorderShortcut(event)).toBeUndefined()
  })
})

describe('annotationReorderShortcutLabel', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows each platform its usual form', () => {
    vi.stubGlobal('navigator', { platform: 'MacIntel' })
    expect(annotationReorderShortcutLabel('forward')).toBe('⌘]')
    expect(annotationReorderShortcutLabel('backward')).toBe('⌘[')
    expect(annotationReorderShortcutLabel('front')).toBe('⇧⌘]')
    expect(annotationReorderShortcutLabel('back')).toBe('⇧⌘[')
    vi.stubGlobal('navigator', { platform: 'Win32' })
    expect(annotationReorderShortcutLabel('forward')).toBe('Ctrl+]')
    expect(annotationReorderShortcutLabel('backward')).toBe('Ctrl+[')
    expect(annotationReorderShortcutLabel('front')).toBe('Ctrl+Shift+]')
    expect(annotationReorderShortcutLabel('back')).toBe('Ctrl+Shift+[')
  })
})

describe('useAnnotationShortcuts', () => {
  const NET = 'net_1'
  const FORWARD: KeyboardEventInit = {
    code: 'BracketRight',
    key: ']',
    metaKey: true,
  }

  const press = (init: KeyboardEventInit = FORWARD) => {
    const event = keydown(init)
    window.dispatchEvent(event)
    return event
  }

  const select = (uuids: string[]): void =>
    useAnnotationStore.getState().setSelected(NET, uuids)

  beforeEach(() => {
    reorderSelectedAnnotations.mockReset()
    reorderSelectedAnnotations.mockReturnValue(true)
    useWorkspaceStore.setState((state) => {
      state.workspace.currentNetworkId = NET
    })
    select(['a1'])
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('reorders the selected annotations and keeps the key from the browser', () => {
    const { unmount } = renderHook(() => useAnnotationShortcuts())

    expect(press().defaultPrevented).toBe(true)
    expect(reorderSelectedAnnotations).toHaveBeenLastCalledWith(NET, 'forward')
    press({ code: 'BracketLeft', key: '[', ctrlKey: true })
    expect(reorderSelectedAnnotations).toHaveBeenLastCalledWith(NET, 'backward')
    press({ code: 'BracketRight', key: '}', metaKey: true, shiftKey: true })
    expect(reorderSelectedAnnotations).toHaveBeenLastCalledWith(NET, 'front')
    press({ code: 'BracketLeft', key: '{', ctrlKey: true, shiftKey: true })
    expect(reorderSelectedAnnotations).toHaveBeenLastCalledWith(NET, 'back')
    expect(reorderSelectedAnnotations).toHaveBeenCalledTimes(4)

    unmount()
    press()
    expect(reorderSelectedAnnotations).toHaveBeenCalledTimes(4)
  })

  it('leaves every key to the browser with no annotation selected', () => {
    select([])
    renderHook(() => useAnnotationShortcuts())
    // ⌘[ is the browser's Back
    expect(
      press({ code: 'BracketLeft', key: '[', metaKey: true }).defaultPrevented,
    ).toBe(false)
    expect(press().defaultPrevented).toBe(false)
    expect(reorderSelectedAnnotations).not.toHaveBeenCalled()
  })

  it("leaves other networks' selections alone", () => {
    select([])
    useAnnotationStore.getState().setSelected('other', ['a1'])
    renderHook(() => useAnnotationShortcuts())
    expect(press().defaultPrevented).toBe(false)
    expect(reorderSelectedAnnotations).not.toHaveBeenCalled()
  })

  it("takes a held key's repeats without reordering again", () => {
    renderHook(() => useAnnotationShortcuts())
    press()
    expect(press({ ...FORWARD, repeat: true }).defaultPrevented).toBe(true)
    expect(reorderSelectedAnnotations).toHaveBeenCalledTimes(1)
  })

  it('skips an event already handled or mid-composition', () => {
    renderHook(() => useAnnotationShortcuts())
    const handled = keydown(FORWARD)
    handled.preventDefault()
    window.dispatchEvent(handled)
    press({ ...FORWARD, isComposing: true })
    expect(reorderSelectedAnnotations).not.toHaveBeenCalled()
  })

  it('stays out of text fields, the table browser, menus and modals', () => {
    renderHook(() => useAnnotationShortcuts())
    ;[
      '<input id="x" />',
      '<textarea id="x"></textarea>',
      // The table browser's grid
      '<div id="x" tabindex="0"></div>',
      '<div role="menu"><div id="x" role="menuitem" tabindex="0"></div></div>',
      // The annotation text box inside the renderer
      '<div data-testid="cyjs-renderer"><textarea id="x"></textarea></div>',
    ].forEach((html) => {
      document.body.innerHTML = html
      document.getElementById('x')!.focus()
      expect(press().defaultPrevented).toBe(false)
    })

    document.body.innerHTML = '<div class="MuiModal-root"></div>'
    expect(press().defaultPrevented).toBe(false)
    expect(reorderSelectedAnnotations).not.toHaveBeenCalled()
  })

  it('acts while the focus is inside the network renderer', () => {
    renderHook(() => useAnnotationShortcuts())
    document.body.innerHTML =
      '<div data-testid="cyjs-renderer"><div id="x" tabindex="0"></div></div>'
    document.getElementById('x')!.focus()
    expect(press().defaultPrevented).toBe(true)
    expect(reorderSelectedAnnotations).toHaveBeenCalledTimes(1)
  })
})
