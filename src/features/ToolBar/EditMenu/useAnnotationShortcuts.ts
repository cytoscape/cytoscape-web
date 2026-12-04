import { useEffect } from 'react'

import {
  duplicateSelectedAnnotations,
  nudgeAnnotations,
  reorderSelectedAnnotations,
  type ReorderKind,
} from '../../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../../data/hooks/stores/AnnotationStore'
import { useRendererFunctionStore } from '../../../data/hooks/stores/RendererFunctionStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { logUi } from '../../../debug'
import { moveUpdates } from '../../NetworkPanel/CyjsRenderer/annotations/annotationEditing'
import {
  isApplePlatform,
  isCanvasFocused,
} from '../SelectMenu/useSelectAllShortcut'
import { isModalOpen } from './useUndoRedoShortcuts'

/**
 * The order command a keydown names: Ctrl/⌘+] forward, Ctrl/⌘+[ backward,
 * and with Shift front and back. It matches `event.code`, the physical key,
 * because Shift changes `event.key` (']' becomes '}' on a US layout). Ctrl and
 * ⌘ are both accepted on every platform (see `isApplePlatform`).
 */
export const annotationReorderShortcut = (
  event: KeyboardEvent,
): ReorderKind | undefined => {
  if (event.altKey || event.metaKey === event.ctrlKey) return undefined
  // A `keydown` can be a plain `Event` with no `code` (#849); `===` is safe.
  if (event.code === 'BracketRight') {
    return event.shiftKey ? 'front' : 'forward'
  }
  if (event.code === 'BracketLeft') {
    return event.shiftKey ? 'back' : 'backward'
  }
  return undefined
}

const REORDER_KEYS: Record<ReorderKind, { shift: boolean; key: string }> = {
  front: { shift: true, key: ']' },
  forward: { shift: false, key: ']' },
  backward: { shift: false, key: '[' },
  back: { shift: true, key: '[' },
}

/** An order command's shortcut as the annotation context menu shows it */
export const annotationReorderShortcutLabel = (kind: ReorderKind): string => {
  const { shift, key } = REORDER_KEYS[kind]
  if (isApplePlatform()) return `${shift ? '⇧' : ''}⌘${key}`
  return `Ctrl+${shift ? 'Shift+' : ''}${key}`
}

/** An order command's shortcuts in `aria-keyshortcuts` form */
export const annotationReorderKeyShortcuts = (kind: ReorderKind): string => {
  const { shift, key } = REORDER_KEYS[kind]
  const modifiers = shift ? '+Shift' : ''
  return `Control${modifiers}+${key} Meta${modifiers}+${key}`
}

/**
 * Whether a keydown is Ctrl/⌘+D, Duplicate. It matches `event.code`, the
 * physical key, so a non-Latin layout still duplicates.
 */
export const isAnnotationDuplicateShortcut = (event: KeyboardEvent): boolean =>
  !event.altKey &&
  !event.shiftKey &&
  event.metaKey !== event.ctrlKey &&
  // A `keydown` can be a plain `Event` with no `code` (#849); `===` is safe.
  event.code === 'KeyD'

/** Desktop's nudge steps, in screen pixels: 2, and 15 with Shift */
const NUDGE_STEP = 2
const NUDGE_SHIFT_STEP = 15

const NUDGE_DIRECTIONS: Record<string, { x: number; y: number }> = {
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
}

/**
 * The nudge an arrow keydown names, in screen pixels: 2, 15 with Shift.
 * Ctrl, ⌘ and Alt are left alone (they move the caret or the page).
 */
export const annotationNudgeShortcut = (
  event: KeyboardEvent,
): { dx: number; dy: number } | undefined => {
  if (event.altKey || event.ctrlKey || event.metaKey) return undefined
  // A `keydown` can be a plain `Event` with no `key` (#849)
  const key: unknown = event.key
  if (typeof key !== 'string' || !Object.hasOwn(NUDGE_DIRECTIONS, key)) {
    return undefined
  }
  const step = event.shiftKey ? NUDGE_SHIFT_STEP : NUDGE_STEP
  const { x, y } = NUDGE_DIRECTIONS[key]
  // `+ 0` turns -0 into 0
  return { dx: x * step + 0, dy: y * step + 0 }
}

/** The network canvas's zoom, or 1 when its renderer is not mounted */
const canvasZoom = (networkId: string): number => {
  const zoom: unknown = useRendererFunctionStore
    .getState()
    .getFunction('cyjs', 'zoom', networkId)?.()
  return typeof zoom === 'number' && zoom > 0 ? zoom : 1
}

/** Moves the selection, group members included, by a screen-pixel step */
const nudgeSelection = (
  networkId: string,
  step: { dx: number; dy: number },
): boolean => {
  const store = useAnnotationStore.getState()
  const zoom = canvasZoom(networkId)
  const updates = moveUpdates(
    store.get(networkId),
    store.selected[networkId] ?? [],
    step.dx / zoom,
    step.dy / zoom,
  )
  return nudgeAnnotations(networkId, updates)
}

/** Whether the network has an annotation selected */
const hasSelectedAnnotation = (networkId: string): boolean =>
  (useAnnotationStore.getState().selected[networkId]?.length ?? 0) > 0

/**
 * Keyboard commands on the selected annotations of the current network:
 * Ctrl/⌘+] and [ bring them forward and send them backward one step, and
 * with Shift to the front and back, each as one "Reorder Annotations" undo
 * entry. The arrow keys nudge them 2 screen pixels, 15 with Shift; a burst
 * of nudges is one "Move Annotation(s)" entry (`nudgeAnnotations`). Ctrl/⌘+D
 * duplicates them as one "Duplicate Annotation(s)" entry. They act only
 * while the network canvas has the keyboard and no modal is open. With no
 * annotation selected every key keeps its browser default (⌘[ is Back and
 * ⌘D is Bookmark in Chrome and Safari).
 */
export const useAnnotationShortcuts = (): void => {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return
      const step = annotationNudgeShortcut(event)
      if (step !== undefined) {
        if (!isCanvasFocused() || isModalOpen()) return
        const networkId =
          useWorkspaceStore.getState().workspace.currentNetworkId
        if (networkId === '' || !hasSelectedAnnotation(networkId)) return
        event.preventDefault()
        // Key repeats keep moving; the burst stays one undo entry
        nudgeSelection(networkId, step)
        return
      }
      if (isAnnotationDuplicateShortcut(event)) {
        if (!isCanvasFocused() || isModalOpen()) return
        const networkId =
          useWorkspaceStore.getState().workspace.currentNetworkId
        if (networkId === '' || !hasSelectedAnnotation(networkId)) return
        // ⌘D is the browser's Bookmark
        event.preventDefault()
        // One press, one duplicate
        if (event.repeat) return
        if (!duplicateSelectedAnnotations(networkId)) return
        logUi.info(`[useAnnotationShortcuts]: duplicate in ${networkId}`)
        return
      }
      const kind = annotationReorderShortcut(event)
      if (kind === undefined || !isCanvasFocused() || isModalOpen()) return
      const networkId = useWorkspaceStore.getState().workspace.currentNetworkId
      if (networkId === '' || !hasSelectedAnnotation(networkId)) return
      event.preventDefault()
      // One press, one undo entry
      if (event.repeat) return
      if (!reorderSelectedAnnotations(networkId, kind)) return
      logUi.info(`[useAnnotationShortcuts]: ${kind} in ${networkId}`)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])
}
