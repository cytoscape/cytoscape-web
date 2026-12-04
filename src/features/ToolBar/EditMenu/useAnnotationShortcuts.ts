import { useEffect } from 'react'

import {
  reorderSelectedAnnotations,
  type ReorderKind,
} from '../../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../../data/hooks/stores/AnnotationStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { logUi } from '../../../debug'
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

/** Whether the network has an annotation selected */
const hasSelectedAnnotation = (networkId: string): boolean =>
  (useAnnotationStore.getState().selected[networkId]?.length ?? 0) > 0

/**
 * Keyboard commands on the selected annotations of the current network:
 * Ctrl/⌘+] and [ bring them forward and send them backward one step, and
 * with Shift to the front and back, each as one "Reorder Annotations" undo
 * entry. They act only while the network canvas has the keyboard and no
 * modal is open. With no annotation selected every key keeps its browser
 * default (⌘[ is Back in Chrome and Safari).
 */
export const useAnnotationShortcuts = (): void => {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return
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
