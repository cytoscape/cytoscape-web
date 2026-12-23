import DeleteIcon from '@mui/icons-material/Delete'
import {
  Divider,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Tooltip,
} from '@mui/material'
import { ReactElement, useEffect } from 'react'

import { deleteSelectedAnnotations } from '../../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../../data/hooks/stores/AnnotationStore'
import { useContextMenuItemStore } from '../../../data/hooks/stores/ContextMenuItemStore'
import { logUi } from '../../../debug'
import {
  ANNOTATION_TYPE_LABELS,
  type CreatableAnnotationType,
  CREATABLE_TYPES,
} from '../../../models/AnnotationModel'
import { IdType } from '../../../models/IdType'
import { ContextMenuTarget } from '../../../models/StoreModel/ContextMenuItemStoreModel'
import { NetworkView } from '../../../models/ViewModel'
import { catalogAppId, trackEvent } from '@/data/analytics/trackEvent'
import { TYPE_ICONS } from '@/features/AnnotationPanel/annotationTypeIcons'

export interface ContextMenuState {
  open: boolean
  anchorPosition: { top: number; left: number } | null
  networkPosition: [number, number] | null
  clickedNodeId: IdType | null
  clickedEdgeId: IdType | null
  networkId: IdType
}

interface NetworkContextMenuProps {
  contextMenu: ContextMenuState
  networkView: NetworkView | undefined
  onClose: () => void
  onCreateNode: (position: [number, number]) => void
  onCreateEdgeFromNode: (sourceNodeId: IdType) => void
  /**
   * Adds an annotation at the right-clicked point. Absent when annotations are
   * read-only, which hides every annotation item.
   */
  onCreateAnnotation?: (
    type: CreatableAnnotationType,
    position: [number, number],
  ) => void
  isHierarchy?: boolean
}

/**
 * Context menu for network canvas interactions
 * Shows different options based on what was right-clicked:
 * - Empty space: "Create Node", "Add <Type> Annotation" and "Delete Selected
 *   Annotations" (a right-click there keeps the annotation selection)
 * - Node: "Create Edge from this Node"
 * - Edge: (future: "Delete Edge", "Edit Properties")
 */
export const NetworkContextMenu = ({
  contextMenu,
  networkView,
  onClose,
  onCreateNode,
  onCreateEdgeFromNode,
  onCreateAnnotation,
  isHierarchy = false,
}: NetworkContextMenuProps): ReactElement => {
  // Read app-registered items from store
  const registeredItems = useContextMenuItemStore((state) => state.items)

  // The selection can name annotations that no longer exist: a delete through
  // the app API leaves it as it was.
  const hasSelectedAnnotations = useAnnotationStore((state) => {
    const selected = new Set(
      state.selected[contextMenu.networkId]?.map((uuid) => uuid.toLowerCase()),
    )
    return (state.annotations[contextMenu.networkId] ?? []).some((a) =>
      selected.has(a.uuid.toLowerCase()),
    )
  })

  // Determine current target type
  const target: ContextMenuTarget =
    contextMenu.clickedNodeId !== null
      ? 'node'
      : contextMenu.clickedEdgeId !== null
        ? 'edge'
        : 'canvas'

  // Filter items matching the current target
  const appItems = registeredItems.filter((item) =>
    (item.targetTypes ?? ['node', 'edge']).includes(target),
  )

  // Check if current view supports creation
  const canCreateInView = (): boolean => {
    if (networkView === undefined) {
      return true // Default view supports creation
    }
    const viewType = networkView.type
    // Only allow creation in node-link diagrams
    return viewType === undefined || viewType === 'nodeLink'
  }

  const isCreationEnabled = canCreateInView() && !isHierarchy

  const handleCreateNode = (event?: React.MouseEvent): void => {
    logUi.info('[NetworkContextMenu] handleCreateNode called', {
      hasPosition: !!contextMenu.networkPosition,
      position: contextMenu.networkPosition,
      eventTarget: event?.target,
    })

    if (event) {
      logUi.info('[NetworkContextMenu] handleCreateNode: Stopping propagation')
      event.stopPropagation()
      event.preventDefault()
    }

    if (contextMenu.networkPosition) {
      logUi.info('[NetworkContextMenu] handleCreateNode: Calling onCreateNode')
      onCreateNode(contextMenu.networkPosition)
    } else {
      logUi.warn(
        '[NetworkContextMenu] handleCreateNode: No network position available',
      )
    }
    logUi.info('[NetworkContextMenu] handleCreateNode: Calling onClose')
    onClose()
  }

  const handleCreateEdgeFromNode = (event?: React.MouseEvent): void => {
    logUi.info('[NetworkContextMenu] handleCreateEdgeFromNode called', {
      clickedNodeId: contextMenu.clickedNodeId,
      eventTarget: event?.target,
    })

    if (event) {
      logUi.info(
        '[NetworkContextMenu] handleCreateEdgeFromNode: Stopping propagation',
      )
      event.stopPropagation()
      event.preventDefault()
    }

    if (contextMenu.clickedNodeId) {
      logUi.info(
        '[NetworkContextMenu] handleCreateEdgeFromNode: Calling onCreateEdgeFromNode with',
        contextMenu.clickedNodeId,
      )
      onCreateEdgeFromNode(contextMenu.clickedNodeId)
    } else {
      logUi.warn(
        '[NetworkContextMenu] handleCreateEdgeFromNode: No clickedNodeId available',
      )
    }
    logUi.info('[NetworkContextMenu] handleCreateEdgeFromNode: Calling onClose')
    onClose()
  }

  // Determine what was clicked
  const clickedOnNode = contextMenu.clickedNodeId !== null
  const clickedOnEdge = contextMenu.clickedEdgeId !== null
  const clickedOnCanvas = !clickedOnNode && !clickedOnEdge

  // Only the annotation items have icons. The other items of that menu are
  // inset to line up with them.
  const showAnnotationItems =
    clickedOnCanvas && onCreateAnnotation !== undefined

  // Log when menu state changes
  useEffect(() => {
    logUi.info('[NetworkContextMenu] Menu state changed', {
      open: contextMenu.open,
      clickedOnNode,
      clickedOnEdge,
      clickedOnCanvas,
      clickedNodeId: contextMenu.clickedNodeId,
      clickedEdgeId: contextMenu.clickedEdgeId,
      anchorPosition: contextMenu.anchorPosition,
    })
  }, [
    contextMenu.open,
    clickedOnNode,
    clickedOnEdge,
    clickedOnCanvas,
    contextMenu.clickedNodeId,
    contextMenu.clickedEdgeId,
    contextMenu.anchorPosition,
  ])

  return (
    <Menu
      open={contextMenu.open}
      onClose={(event, reason) => {
        logUi.info('[NetworkContextMenu] Menu onClose called', {
          reason,
          event,
        })
        // Type guard: check if event has stopPropagation method
        if (event && typeof (event as any).stopPropagation === 'function') {
          ;(event as any).stopPropagation()
        }
        onClose()
      }}
      onClick={(e) => {
        logUi.info('[NetworkContextMenu] Menu onClick fired', {
          target: e.target,
          currentTarget: e.currentTarget,
        })
        e.stopPropagation()
      }}
      anchorReference="anchorPosition"
      anchorPosition={
        contextMenu.anchorPosition
          ? {
              top: contextMenu.anchorPosition.top,
              left: contextMenu.anchorPosition.left,
            }
          : undefined
      }
      MenuListProps={{
        'aria-labelledby': 'network-context-menu',
        onClick: (e) => {
          logUi.info('[NetworkContextMenu] MenuList onClick fired', {
            target: e.target,
            currentTarget: e.currentTarget,
          })
          e.stopPropagation()
        },
      }}
      slotProps={{
        root: {
          onMouseDown: (e) => {
            logUi.info(
              '[NetworkContextMenu] Root mouse down, checking whether to close context menu',
              {
                target: e.target,
                currentTarget: e.currentTarget,
              },
            )
            // Only close if clicking outside of menu items (i.e., on the backdrop)
            const target = e.target
            if (
              target instanceof HTMLElement &&
              target.classList.contains('MuiModal-backdrop')
            ) {
              onClose()
            }
          },
        },
      }}
    >
      {/* Empty canvas: Show "Create Node" */}
      {clickedOnCanvas && (
        <Tooltip
          title={
            isHierarchy
              ? 'Creation not available for hierarchy networks'
              : !isCreationEnabled
                ? 'Creation not available in circle packing view. Switch to node-link view to create elements.'
                : ''
          }
          placement="left"
        >
          <span>
            <MenuItem
              onClick={(e) => {
                logUi.info(
                  '[NetworkContextMenu] Create Node MenuItem onClick fired',
                  {
                    target: e.target,
                    currentTarget: e.currentTarget,
                  },
                )
                handleCreateNode(e)
              }}
              disabled={!isCreationEnabled}
            >
              <ListItemText inset={showAnnotationItems}>
                Create Node
              </ListItemText>
            </MenuItem>
          </span>
        </Tooltip>
      )}

      {/* Empty canvas: Desktop's "Add > <Type> Annotation..." */}
      {showAnnotationItems && <Divider />}
      {showAnnotationItems &&
        CREATABLE_TYPES.map((type) => {
          const Icon = TYPE_ICONS[type]
          return (
            <MenuItem
              key={type}
              data-testid={`context-add-annotation-${type}`}
              disabled={!canCreateInView()}
              onClick={(event) => {
                event.stopPropagation()
                if (contextMenu.networkPosition !== null) {
                  onCreateAnnotation(type, contextMenu.networkPosition)
                }
                onClose()
              }}
            >
              <ListItemIcon>
                <Icon />
              </ListItemIcon>
              <ListItemText>
                Add {ANNOTATION_TYPE_LABELS[type]} Annotation
                {type === 'Image' || type === 'Arrow' ? '...' : ''}
              </ListItemText>
            </MenuItem>
          )
        })}

      {/* Node clicked: Show "Create Edge from this Node" */}
      {clickedOnNode && (
        <Tooltip
          title={
            isHierarchy
              ? 'Creation not available for hierarchy networks'
              : !isCreationEnabled
                ? 'Creation not available in circle packing view. Switch to node-link view to create elements.'
                : ''
          }
          placement="left"
        >
          <span>
            <MenuItem
              onClick={(e) => {
                logUi.info(
                  '[NetworkContextMenu] Create Edge MenuItem onClick fired',
                  {
                    target: e.target,
                    currentTarget: e.currentTarget,
                  },
                )
                handleCreateEdgeFromNode(e)
              }}
              disabled={!isCreationEnabled}
            >
              <ListItemText>Create Edge from this Node</ListItemText>
            </MenuItem>
          </span>
        </Tooltip>
      )}

      {/* Edge clicked: Future options (Delete, Edit Properties) */}
      {clickedOnEdge && (
        <MenuItem disabled>
          <ListItemText>Edit Edge (Coming soon)</ListItemText>
        </MenuItem>
      )}

      {/* App-registered context menu items */}
      {appItems.map((item) => (
        <MenuItem
          key={item.itemId}
          onClick={() => {
            trackEvent('app_run', {
              app_type: 'plugin',
              app_id:
                item.appId === undefined ? 'custom' : catalogAppId(item.appId),
            })
            item.handler({
              type: target,
              id:
                contextMenu.clickedNodeId ??
                contextMenu.clickedEdgeId ??
                undefined,
              networkId: contextMenu.networkId,
            })
            onClose()
          }}
        >
          <ListItemText inset={showAnnotationItems}>{item.label}</ListItemText>
        </MenuItem>
      ))}

      {/* Empty canvas: always last, after the app items */}
      {showAnnotationItems && <Divider />}
      {showAnnotationItems && (
        <MenuItem
          data-testid="context-delete-annotations"
          disabled={!hasSelectedAnnotations}
          onClick={(event) => {
            event.stopPropagation()
            deleteSelectedAnnotations(contextMenu.networkId)
            onClose()
          }}
        >
          <ListItemIcon>
            <DeleteIcon />
          </ListItemIcon>
          <ListItemText>Delete Selected Annotations</ListItemText>
        </MenuItem>
      )}
    </Menu>
  )
}
