import { useEffect } from 'react'

import {
  copySelectedAnnotations,
  cutSelectedAnnotations,
  pasteAnnotations,
} from '../../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../../data/hooks/stores/AnnotationStore'
import { logUi } from '../../../debug'
import { isCanvasFocused } from '../SelectMenu/useSelectAllShortcut'
import { getDeleteTargetNetworkId } from './useDeleteSelectionShortcut'
import { isModalOpen } from './useUndoRedoShortcuts'

export type AnnotationClipboardCommand = 'copy' | 'cut' | 'paste'

const COMMANDS: Readonly<Record<string, AnnotationClipboardCommand>> = {
  c: 'copy',
  C: 'copy',
  x: 'cut',
  X: 'cut',
  v: 'paste',
  V: 'paste',
}

/**
 * The clipboard command a keydown names: Ctrl/⌘+C, X or V with no other
 * modifier. Ctrl and ⌘ are both accepted on every platform (see
 * `isApplePlatform`).
 */
export const annotationClipboardShortcut = (
  event: KeyboardEvent,
): AnnotationClipboardCommand | undefined => {
  if (event.altKey || event.shiftKey || event.metaKey === event.ctrlKey) {
    return undefined
  }
  // A `keydown` can be a plain `Event` with no `key` (#849).
  return typeof event.key === 'string' &&
    Object.prototype.hasOwnProperty.call(COMMANDS, event.key)
    ? COMMANDS[event.key]
    : undefined
}

const RUN: Record<AnnotationClipboardCommand, (networkId: string) => boolean> =
  {
    copy: copySelectedAnnotations,
    cut: cutSelectedAnnotations,
    paste: pasteAnnotations,
  }

/**
 * Whether the command has something to act on: an annotation selected for
 * copy and cut, annotations copied for paste
 */
const canAct = (
  command: AnnotationClipboardCommand,
  networkId: string,
): boolean => {
  const state = useAnnotationStore.getState()
  return command === 'paste'
    ? (state.clipboard?.annotations.length ?? 0) > 0
    : (state.selected[networkId]?.length ?? 0) > 0
}

/**
 * Ctrl/⌘+C and X copy and cut the selected annotations of the current
 * network; Ctrl/⌘+V pastes the copied ones, as one undo entry each. The
 * clipboard is the annotation store's, in memory: nodes, edges and text
 * never reach it, and the system clipboard is untouched.
 *
 * They act only while the network canvas has the keyboard, no modal is open
 * and no Hierarchy Viewer subnetwork is shown. Copy and cut act only with an
 * annotation selected, paste only with annotations copied; otherwise the key
 * keeps its browser default.
 */
export const useAnnotationClipboardShortcuts = (): void => {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing) return
      const command = annotationClipboardShortcut(event)
      if (command === undefined || !isCanvasFocused() || isModalOpen()) return
      const networkId = getDeleteTargetNetworkId()
      if (networkId === '') return
      if (!canAct(command, networkId)) return
      event.preventDefault()
      // One press, one undo entry
      if (event.repeat || !RUN[command](networkId)) return
      logUi.info(
        `[useAnnotationClipboardShortcuts]: ${command} in ${networkId}`,
      )
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])
}
