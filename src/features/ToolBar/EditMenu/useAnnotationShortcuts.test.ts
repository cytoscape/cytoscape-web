import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAnnotationStore } from '@/data/hooks/stores/AnnotationStore'
import { useRendererFunctionStore } from '@/data/hooks/stores/RendererFunctionStore'
import { useUiStateStore } from '@/data/hooks/stores/UiStateStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import {
  annotationNudgeShortcut,
  annotationReorderShortcut,
  annotationReorderShortcutLabel,
  useAnnotationShortcuts,
} from './useAnnotationShortcuts'

const reorderSelectedAnnotations = vi.fn()
const nudgeAnnotations = vi.fn()
const moveUpdates = vi.fn()
const duplicateSelectedAnnotations = vi.fn()

vi.mock('@/data/edit/annotationEdits', () => ({
  AnnotationEditLabel: { Move: 'Move Annotation(s)' },
  duplicateSelectedAnnotations: (networkId: string) =>
    duplicateSelectedAnnotations(networkId),
  reorderSelectedAnnotations: (networkId: string, kind: string) =>
    reorderSelectedAnnotations(networkId, kind),
  nudgeAnnotations: (networkId: string, updates: unknown) =>
    nudgeAnnotations(networkId, updates),
}))

vi.mock(
  '@/features/NetworkPanel/CyjsRenderer/annotations/annotationEditing',
  () => ({
    moveUpdates: (...args: unknown[]) => moveUpdates(...args),
  }),
)

const keydown = (init: KeyboardEventInit): KeyboardEvent =>
  new KeyboardEvent('keydown', { cancelable: true, ...init })

describe('annotationNudgeShortcut', () => {
  it('maps the arrow keys to 2 px steps, 15 px with Shift', () => {
    const cases: [KeyboardEventInit, { dx: number; dy: number }][] = [
      [{ key: 'ArrowUp' }, { dx: 0, dy: -2 }],
      [{ key: 'ArrowDown' }, { dx: 0, dy: 2 }],
      [{ key: 'ArrowLeft' }, { dx: -2, dy: 0 }],
      [{ key: 'ArrowRight' }, { dx: 2, dy: 0 }],
      [
        { key: 'ArrowUp', shiftKey: true },
        { dx: 0, dy: -15 },
      ],
      [
        { key: 'ArrowDown', shiftKey: true },
        { dx: 0, dy: 15 },
      ],
      [
        { key: 'ArrowLeft', shiftKey: true },
        { dx: -15, dy: 0 },
      ],
      [
        { key: 'ArrowRight', shiftKey: true },
        { dx: 15, dy: 0 },
      ],
      [
        { key: 'ArrowRight', repeat: true },
        { dx: 2, dy: 0 },
      ],
    ]
    cases.forEach(([init, step]) =>
      expect(annotationNudgeShortcut(keydown(init))).toEqual(step),
    )
  })

  it('rejects other keys and modifiers', () => {
    const cases: KeyboardEventInit[] = [
      { key: 'ArrowUp', ctrlKey: true },
      { key: 'ArrowUp', metaKey: true },
      { key: 'ArrowUp', altKey: true },
      { key: 'ArrowLeft', shiftKey: true, metaKey: true },
      { key: 'Up' },
      { key: 'a' },
      { key: 'Delete' },
      { key: 'Escape' },
    ]
    cases.forEach((init) =>
      expect(annotationNudgeShortcut(keydown(init))).toBeUndefined(),
    )
    expect(
      annotationNudgeShortcut(new Event('keydown') as KeyboardEvent),
    ).toBeUndefined()
  })
})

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
    useUiStateStore.setState((state) => {
      state.ui.activeNetworkView = ''
    })
    select(['a1'])
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('is inert while a Hierarchy subnetwork view is active', () => {
    duplicateSelectedAnnotations.mockReset()
    nudgeAnnotations.mockReset()
    renderHook(() => useAnnotationShortcuts())
    useUiStateStore.setState((state) => {
      state.ui.activeNetworkView = `${NET}_subsystem`
    })
    expect(press().defaultPrevented).toBe(false)
    expect(
      press({ code: 'KeyD', key: 'd', metaKey: true }).defaultPrevented,
    ).toBe(false)
    expect(press({ key: 'ArrowUp' }).defaultPrevented).toBe(false)
    expect(reorderSelectedAnnotations).not.toHaveBeenCalled()
    expect(duplicateSelectedAnnotations).not.toHaveBeenCalled()
    expect(nudgeAnnotations).not.toHaveBeenCalled()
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

  describe('arrow-key nudge', () => {
    const UPDATES = [{ uuid: 'a1', patch: { fields: { x: 1, y: 0 } } }]

    beforeEach(() => {
      moveUpdates.mockReset()
      moveUpdates.mockReturnValue(UPDATES)
      nudgeAnnotations.mockReset()
      nudgeAnnotations.mockReturnValue(true)
      useRendererFunctionStore
        .getState()
        .setFunction('cyjs', 'zoom', () => 4, NET)
    })

    it('moves the selection by screen pixels over the zoom', () => {
      renderHook(() => useAnnotationShortcuts())
      expect(press({ key: 'ArrowRight' }).defaultPrevented).toBe(true)
      expect(moveUpdates).toHaveBeenLastCalledWith(
        expect.anything(),
        ['a1'],
        0.5,
        0,
      )
      expect(nudgeAnnotations).toHaveBeenLastCalledWith(NET, UPDATES)
      press({ key: 'ArrowUp', shiftKey: true })
      expect(moveUpdates).toHaveBeenLastCalledWith(
        expect.anything(),
        ['a1'],
        0,
        -3.75,
      )
      // Key repeats keep moving; the edit store merges the burst
      expect(press({ key: 'ArrowUp', repeat: true }).defaultPrevented).toBe(
        true,
      )
      expect(nudgeAnnotations).toHaveBeenCalledTimes(3)
      expect(reorderSelectedAnnotations).not.toHaveBeenCalled()
    })

    it('leaves arrow keys to the browser with no annotation selected', () => {
      select([])
      renderHook(() => useAnnotationShortcuts())
      expect(press({ key: 'ArrowDown' }).defaultPrevented).toBe(false)
      expect(nudgeAnnotations).not.toHaveBeenCalled()
    })

    it('stays out of text fields, the table browser, menus and modals', () => {
      renderHook(() => useAnnotationShortcuts())
      ;[
        '<input id="x" />',
        '<div id="x" tabindex="0"></div>',
        '<div role="menu"><div id="x" role="menuitem" tabindex="0"></div></div>',
        '<div data-testid="cyjs-renderer"><textarea id="x"></textarea></div>',
      ].forEach((html) => {
        document.body.innerHTML = html
        document.getElementById('x')!.focus()
        expect(press({ key: 'ArrowLeft' }).defaultPrevented).toBe(false)
      })
      document.body.innerHTML = '<div class="MuiModal-root"></div>'
      expect(press({ key: 'ArrowLeft' }).defaultPrevented).toBe(false)
      expect(nudgeAnnotations).not.toHaveBeenCalled()
    })
  })

  describe('Ctrl/⌘+D duplicate', () => {
    const DUPLICATE: KeyboardEventInit = {
      code: 'KeyD',
      key: 'd',
      metaKey: true,
    }

    beforeEach(() => {
      duplicateSelectedAnnotations.mockReset()
      duplicateSelectedAnnotations.mockReturnValue(true)
    })

    it('duplicates the selection and keeps the key from the browser', () => {
      renderHook(() => useAnnotationShortcuts())
      expect(press(DUPLICATE).defaultPrevented).toBe(true)
      expect(duplicateSelectedAnnotations).toHaveBeenLastCalledWith(NET)
      press({ code: 'KeyD', key: 'd', ctrlKey: true })
      expect(duplicateSelectedAnnotations).toHaveBeenCalledTimes(2)
      // A held key duplicates once
      expect(press({ ...DUPLICATE, repeat: true }).defaultPrevented).toBe(true)
      expect(duplicateSelectedAnnotations).toHaveBeenCalledTimes(2)
      expect(reorderSelectedAnnotations).not.toHaveBeenCalled()
    })

    it('rejects other modifiers', () => {
      renderHook(() => useAnnotationShortcuts())
      ;[
        { code: 'KeyD', key: 'd' },
        { code: 'KeyD', key: 'D', metaKey: true, shiftKey: true },
        { code: 'KeyD', key: 'd', metaKey: true, altKey: true },
        { code: 'KeyD', key: 'd', metaKey: true, ctrlKey: true },
      ].forEach((init) => expect(press(init).defaultPrevented).toBe(false))
      expect(duplicateSelectedAnnotations).not.toHaveBeenCalled()
    })

    it('leaves ⌘D to the browser with no annotation selected', () => {
      select([])
      renderHook(() => useAnnotationShortcuts())
      expect(press(DUPLICATE).defaultPrevented).toBe(false)
      expect(duplicateSelectedAnnotations).not.toHaveBeenCalled()
    })

    it('stays out of text fields, the table browser, menus and modals', () => {
      renderHook(() => useAnnotationShortcuts())
      ;[
        '<input id="x" />',
        '<div id="x" tabindex="0"></div>',
        '<div role="menu"><div id="x" role="menuitem" tabindex="0"></div></div>',
        '<div data-testid="cyjs-renderer"><textarea id="x"></textarea></div>',
      ].forEach((html) => {
        document.body.innerHTML = html
        document.getElementById('x')!.focus()
        expect(press(DUPLICATE).defaultPrevented).toBe(false)
      })
      document.body.innerHTML = '<div class="MuiModal-root"></div>'
      expect(press(DUPLICATE).defaultPrevented).toBe(false)
      expect(duplicateSelectedAnnotations).not.toHaveBeenCalled()
    })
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
