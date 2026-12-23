import { act, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { copySelectedAnnotationStyle } from '@/data/edit/annotationEdits'
import { useAnnotationStore } from '@/data/hooks/stores/AnnotationStore'
import { useNetworkSummaryStore } from '@/data/hooks/stores/NetworkSummaryStore'
import {
  arrow,
  CLASS,
  pipe,
  shape,
  UUID_A,
  UUID_B,
  UUID_C,
} from '@/models/AnnotationModel/impl/testFixtures'
import { createNetworkSummary } from '@/models/NetworkSummaryModel/impl/networkSummaryImpl'
import { ValueTypeName } from '@/models/TableModel/ValueTypeName'

import { AnnotationContextMenu } from './AnnotationContextMenu'

const backdrop = (): HTMLElement => {
  const el = document.querySelector('.MuiModal-backdrop')
  if (!(el instanceof HTMLElement)) throw new Error('no backdrop')
  return el
}

describe('AnnotationContextMenu', () => {
  it('closes on a mouse-down outside the menu', () => {
    const onClose = vi.fn()
    render(
      <AnnotationContextMenu
        anchor={{ top: 10, left: 10 }}
        networkId="n1"
        onClose={onClose}
      />,
    )
    fireEvent.mouseDown(backdrop())
    expect(onClose).toHaveBeenCalled()
  })

  it('closes on a right-click outside the menu', () => {
    const onClose = vi.fn()
    render(
      <AnnotationContextMenu
        anchor={{ top: 10, left: 10 }}
        networkId="n1"
        onClose={onClose}
      />,
    )
    fireEvent.contextMenu(backdrop())
    expect(onClose).toHaveBeenCalled()
  })

  it('stays open on a mouse-down on an item', () => {
    const onClose = vi.fn()
    const { getByTestId } = render(
      <AnnotationContextMenu
        anchor={{ top: 10, left: 10 }}
        networkId="n1"
        onClose={onClose}
      />,
    )
    fireEvent.mouseDown(getByTestId('annotation-menu-front'))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('shows icons on the edit rows and indents the rows without one', () => {
    const { getByTestId } = render(
      <AnnotationContextMenu
        anchor={{ top: 10, left: 10 }}
        networkId="n1"
        onClose={vi.fn()}
      />,
    )
    const row = (id: string): HTMLElement =>
      getByTestId(`annotation-menu-${id}`)
    const icons = {
      modify: 'EditIcon',
      'add-arrow': 'ArrowRightAltIcon',
      'copy-style': 'ContentCopyIcon',
      'paste-style': 'ContentPasteIcon',
      delete: 'DeleteIcon',
    }
    for (const [id, icon] of Object.entries(icons)) {
      expect(row(id).querySelector('svg')?.getAttribute('data-testid')).toBe(
        icon,
      )
    }
    for (const id of [
      'front',
      'forward',
      'backward',
      'back',
      'foreground',
      'background',
    ]) {
      expect(row(id).querySelector('svg')).toBeNull()
      expect(row(id).querySelector('.MuiListItemText-inset')).not.toBeNull()
    }
    expect(row('delete').textContent).toBe('Delete Selected Annotations')
  })

  describe('style rows', () => {
    const NET = 'menu-style-net'
    const seed = (strings: string[]): void => {
      act(() => {
        useNetworkSummaryStore.getState().add(
          NET,
          createNetworkSummary({
            networkId: NET,
            name: 'n',
            nodeCount: 0,
            edgeCount: 0,
            properties: [
              {
                predicateString: '__Annotations',
                value: strings,
                dataType: ValueTypeName.ListString,
                subNetworkId: null,
              },
            ],
          }),
        )
        // The canvas reads the list before any right-click
        useAnnotationStore.getState().get(NET)
      })
    }
    const select = (uuids: string[]): void => {
      act(() => {
        useAnnotationStore.getState().setSelected(NET, uuids)
      })
    }
    const disabled = (): Record<string, boolean> => {
      const { getByTestId, unmount } = render(
        <AnnotationContextMenu
          anchor={{ top: 10, left: 10 }}
          networkId={NET}
          onClose={vi.fn()}
        />,
      )
      const out = Object.fromEntries(
        ['copy-style', 'paste-style', 'modify'].map((id) => [
          id,
          getByTestId(`annotation-menu-${id}`).getAttribute('aria-disabled') ===
            'true',
        ]),
      )
      unmount()
      return out
    }

    beforeEach(() => {
      act(() => {
        useNetworkSummaryStore.getState().deleteAll()
        useAnnotationStore.getState().remove(NET)
        useAnnotationStore.getState().setStyleClipboard(undefined)
      })
      seed([shape(), arrow()])
    })

    it('copy needs exactly one annotation selected', () => {
      select([])
      expect(disabled()['copy-style']).toBe(true)
      select([UUID_A, UUID_B])
      expect(disabled()['copy-style']).toBe(true)
      select([UUID_A])
      expect(disabled()['copy-style']).toBe(false)
    })

    it('paste needs a held style and a compatible selected annotation', () => {
      select([UUID_A])
      expect(disabled()['paste-style']).toBe(true)
      copySelectedAnnotationStyle(NET)
      expect(disabled()['paste-style']).toBe(false)
      // An arrow shares no style key with a shape
      select([UUID_B])
      expect(disabled()['paste-style']).toBe(true)
      select([UUID_A, UUID_B])
      expect(disabled()['paste-style']).toBe(false)
    })

    it('Modify Annotation... opens on one or several selected', () => {
      select([])
      expect(disabled()['modify']).toBe(true)
      select([UUID_A])
      expect(disabled()['modify']).toBe(false)
      select([UUID_A, UUID_B])
      expect(disabled()['modify']).toBe(false)
    })

    it('Modify Annotation... is disabled when the one selected is a group', () => {
      act(() => {
        useNetworkSummaryStore.getState().deleteAll()
        useAnnotationStore.getState().remove(NET)
      })
      seed([
        shape({ parent: UUID_C }),
        pipe({
          type: `${CLASS}.GroupAnnotation`,
          uuid: UUID_C,
          canvas: 'foreground',
          name: 'G',
          x: '0',
          y: '0',
          z: '1',
          memberUUIDs: UUID_A,
        }),
      ])
      select([UUID_C])
      expect(disabled()['modify']).toBe(true)
      select([UUID_A])
      expect(disabled()['modify']).toBe(false)
    })
  })

  describe('order rows', () => {
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    const shortcuts = (): Record<string, string | null> => {
      const { getByTestId } = render(
        <AnnotationContextMenu
          anchor={{ top: 10, left: 10 }}
          networkId="n1"
          onClose={vi.fn()}
        />,
      )
      return Object.fromEntries(
        ['front', 'forward', 'backward', 'back'].map((kind) => [
          kind,
          getByTestId(`annotation-menu-${kind}-shortcut`).textContent,
        ]),
      )
    }

    it('show the macOS key text', () => {
      vi.stubGlobal('navigator', { platform: 'MacIntel' })
      expect(shortcuts()).toEqual({
        front: '⇧⌘]',
        forward: '⌘]',
        backward: '⌘[',
        back: '⇧⌘[',
      })
    })

    it('show the Ctrl key text elsewhere', () => {
      vi.stubGlobal('navigator', { platform: 'Win32' })
      expect(shortcuts()).toEqual({
        front: 'Ctrl+Shift+]',
        forward: 'Ctrl+]',
        backward: 'Ctrl+[',
        back: 'Ctrl+Shift+[',
      })
    })
  })
})
