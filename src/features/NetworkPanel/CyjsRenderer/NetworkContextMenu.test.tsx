import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { deleteSelectedAnnotations } from '../../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../../data/hooks/stores/AnnotationStore'
import { useContextMenuItemStore } from '../../../data/hooks/stores/ContextMenuItemStore'
import {
  type Annotation,
  AnnotationType,
  CREATABLE_TYPES,
} from '../../../models/AnnotationModel'
import { type ContextMenuState, NetworkContextMenu } from './NetworkContextMenu'

vi.mock('../../../data/edit/annotationEdits', () => ({
  deleteSelectedAnnotations: vi.fn(),
}))

const CANVAS: ContextMenuState = {
  open: true,
  anchorPosition: { top: 10, left: 10 },
  networkPosition: [3, 4],
  clickedNodeId: null,
  clickedEdgeId: null,
  networkId: 'n1',
}

const ICONS: Record<string, string> = {
  [AnnotationType.Text]: 'TextFieldsIcon',
  [AnnotationType.BoundedText]: 'NotesIcon',
  [AnnotationType.Shape]: 'CropSquareIcon',
  [AnnotationType.Image]: 'ImageIcon',
  [AnnotationType.Arrow]: 'ArrowRightAltIcon',
}

const renderMenu = (
  contextMenu: ContextMenuState,
  onCreateAnnotation?: () => void,
): void => {
  render(
    <NetworkContextMenu
      contextMenu={contextMenu}
      networkView={undefined}
      onClose={vi.fn()}
      onCreateNode={vi.fn()}
      onCreateEdgeFromNode={vi.fn()}
      onCreateAnnotation={onCreateAnnotation}
    />,
  )
}

const itemNamed = (name: string): HTMLElement =>
  screen.getByRole('menuitem', { name })

describe('NetworkContextMenu', () => {
  afterEach(cleanup)

  it('shows the type icon on each Add Annotation item', () => {
    renderMenu(CANVAS, vi.fn())
    for (const type of CREATABLE_TYPES) {
      const item = screen.getByTestId(`context-add-annotation-${type}`)
      expect(item.querySelector('svg')?.getAttribute('data-testid')).toBe(
        ICONS[type],
      )
    }
  })

  it('adds the annotation at the clicked point', () => {
    const onCreateAnnotation = vi.fn()
    renderMenu(CANVAS, onCreateAnnotation)
    fireEvent.click(itemNamed('Add Shape Annotation'))
    expect(onCreateAnnotation).toHaveBeenCalledWith('Shape', [3, 4])
  })

  it('lines Create Node up with the icon rows, without an icon', () => {
    renderMenu(CANVAS, vi.fn())
    const item = itemNamed('Create Node')
    expect(item.querySelector('svg')).toBeNull()
    expect(item.querySelector('.MuiListItemText-inset')).not.toBeNull()
  })

  it('does not indent items when no item has an icon', () => {
    renderMenu(CANVAS)
    expect(
      itemNamed('Create Node').querySelector('.MuiListItemText-inset'),
    ).toBeNull()
    cleanup()

    renderMenu({ ...CANVAS, clickedNodeId: '1' }, vi.fn())
    const edgeItem = itemNamed('Create Edge from this Node')
    expect(edgeItem.querySelector('svg')).toBeNull()
    expect(edgeItem.querySelector('.MuiListItemText-inset')).toBeNull()
  })

  describe('Delete Selected Annotations', () => {
    const annotate = (networkId: string, uuids: string[]): void => {
      act(() =>
        useAnnotationStore.setState({
          annotations: {
            [networkId]: uuids.map((uuid) => ({ uuid }) as Annotation),
          },
        }),
      )
    }
    const select = (networkId: string, uuids: string[]): void => {
      act(() =>
        useAnnotationStore.setState({ selected: { [networkId]: uuids } }),
      )
    }
    const deleteItem = (): HTMLElement | null =>
      screen.queryByTestId('context-delete-annotations')

    beforeEach(() => {
      vi.mocked(deleteSelectedAnnotations).mockClear()
      annotate('n1', ['a'])
      select('n1', [])
    })
    afterEach(() => {
      annotate('n1', [])
      act(() => useContextMenuItemStore.setState({ items: [] }))
    })

    it('deletes the selection of the clicked network', () => {
      select('n1', ['a'])
      renderMenu(CANVAS, vi.fn())
      fireEvent.click(itemNamed('Delete Selected Annotations'))
      expect(deleteSelectedAnnotations).toHaveBeenCalledExactlyOnceWith('n1')
    })

    it('is disabled while the network has no annotation selected', () => {
      select('other', ['a'])
      renderMenu(CANVAS, vi.fn())
      expect(deleteItem()?.getAttribute('aria-disabled')).toBe('true')
    })

    it('is disabled once the selected annotation no longer exists', () => {
      // A delete through the app API leaves the uuid in the selection.
      select('n1', ['A'])
      renderMenu(CANVAS, vi.fn())
      expect(deleteItem()?.getAttribute('aria-disabled')).toBeNull()
      annotate('n1', [])
      expect(deleteItem()?.getAttribute('aria-disabled')).toBe('true')
    })

    it('comes last, after a divider and the app items', () => {
      act(() =>
        useContextMenuItemStore.setState({
          items: [
            {
              itemId: 'app-item',
              label: 'App item',
              targetTypes: ['canvas'],
              handler: vi.fn(),
            },
          ],
        }),
      )
      renderMenu(CANVAS, vi.fn())
      const items = screen.getAllByRole('menuitem')
      expect(items.at(-2)?.textContent).toBe('App item')
      expect(items.at(-1)).toBe(deleteItem())
      expect(
        deleteItem()?.previousElementSibling?.classList.contains(
          'MuiDivider-root',
        ),
      ).toBe(true)
    })

    it('is absent on a read-only network and on a node or an edge', () => {
      select('n1', ['a'])
      renderMenu(CANVAS)
      expect(deleteItem()).toBeNull()
      cleanup()
      renderMenu({ ...CANVAS, clickedNodeId: '1' }, vi.fn())
      expect(deleteItem()).toBeNull()
      cleanup()
      renderMenu({ ...CANVAS, clickedEdgeId: 'e1' }, vi.fn())
      expect(deleteItem()).toBeNull()
    })
  })
})
