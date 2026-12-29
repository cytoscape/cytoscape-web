import BrokenImageIcon from '@mui/icons-material/BrokenImage'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import LockOutlinedIcon from '@mui/icons-material/LockOutlined'
import MoreVertIcon from '@mui/icons-material/MoreVert'
import {
  alpha,
  Box,
  CircularProgress,
  Divider,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Tooltip,
  Typography,
} from '@mui/material'
import { useEffect, useRef, useState } from 'react'

import { StyleDependencies, VisualStyle } from '@/models/VisualStyleModel'
import { FavoriteIcon } from './FavoriteIcon'
import { previewBackgroundColor } from './preview/previewBackground'
import { useStyleThumbnail } from './preview/useStyleThumbnail'

export interface StyleTileAction {
  /** Stable name, for the React key and the test id. */
  id: string
  label: string
  icon?: React.ReactElement
  disabled?: boolean
  /** Set on an on/off action: its state. The icon must show it too. */
  checked?: boolean
  /** Draws a divider above this action. */
  divider?: boolean
  onSelect: () => void
}

export interface StyleTileProps {
  name: string
  /**
   * Style content to preview. Undefined while an off-network style is still
   * being read from IndexedDB, which shows a spinner rather than an empty tile.
   */
  visualStyle?: VisualStyle
  /** The style's options, which change how it draws. */
  dependencies: StyleDependencies
  selected: boolean
  /** Secondary line, e.g. the network a style was copied from. */
  provenance?: string
  actions?: StyleTileAction[]
  /**
   * How many workspace networks use the style. Shown as a small badge, with
   * "Used by N networks" on hover; none when no network uses it.
   */
  usageCount?: number
  /** A favorite (#1070): the star before the name is filled. */
  favorite?: boolean
  /** A preset: a lock before the name, in place of the star. */
  builtin?: boolean
  testId: string
  /** The star was clicked. Never called for a preset. */
  onToggleFavorite: () => void
  onClick: () => void
}

const THUMBNAIL_HEIGHT = 150

/**
 * True once the element has been on screen, so a tile only pays for its
 * thumbnail if it is actually looked at.
 *
 * Returns true immediately when IntersectionObserver is unavailable (jsdom):
 * degrading to "render everything" keeps behaviour correct where laziness is
 * merely an optimization.
 */
const useHasBeenVisible = (
  ref: React.RefObject<HTMLElement | null>,
): boolean => {
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === 'undefined',
  )

  useEffect(() => {
    if (visible) {
      return
    }
    const element = ref.current
    if (element === null) {
      return
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true)
        observer.disconnect()
      }
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref, visible])

  return visible
}

/** Marks a preset, explained on hover. */
const BuiltinLock = (props: { testId: string }): React.ReactElement => (
  <Tooltip title="Built-in — cannot be renamed or deleted">
    {/* MUI hides icons from screen readers; this one carries meaning, and
        the Tooltip names it. */}
    <LockOutlinedIcon
      fontSize="small"
      color="disabled"
      role="img"
      aria-hidden={false}
      data-testid={props.testId}
    />
  </Tooltip>
)

/** The favorite star (#1070). A shortcut for the menu's Favorite item. */
const FavoriteButton = (props: {
  favorite: boolean
  testId: string
  onToggle: () => void
}): React.ReactElement => {
  const { favorite, testId, onToggle } = props
  // A string title: Tooltip also gives it to the button as its aria-label
  return (
    <Tooltip title="Favorite — keeps the style in this browser when you open another workspace">
      <IconButton
        aria-pressed={favorite}
        data-testid={testId}
        onClick={(e) => {
          // Or the tile's own onClick would apply the style too
          e.stopPropagation()
          onToggle()
        }}
        sx={{
          // The margin takes back the padding: the button is laid out as its
          // 20px icon alone, so the star lines up with the name and with the
          // lock of other tiles
          p: 0.5,
          m: -0.5,
          color: 'action.disabled',
          '&:hover, &:focus-visible': { color: 'action.active' },
        }}
      >
        <FavoriteIcon favorite={favorite} />
      </IconButton>
    </Tooltip>
  )
}

const UsageBadge = (props: {
  count: number
  testId: string
}): React.ReactElement => {
  const { count, testId } = props
  // A string title: Tooltip also gives it to the badge as its aria-label
  return (
    <Tooltip title={`Used by ${count} network${count === 1 ? '' : 's'}`}>
      <Box
        data-testid={testId}
        sx={{
          flexShrink: 0,
          alignSelf: 'flex-end',
          boxSizing: 'border-box',
          minWidth: 20,
          height: 20,
          px: 0.25,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 12,
          fontWeight: 600,
          lineHeight: 1,
          color: 'primary.main',
          backgroundColor: (theme) => alpha(theme.palette.primary.light, 0.15),
          border: (theme) => `1px solid ${theme.palette.primary.main}`,
          borderRadius: 1,
        }}
      >
        {count < 100 ? count : '99+'}
      </Box>
    </Tooltip>
  )
}

/**
 * One style in the picker grid: a thumbnail of the style rendered on the
 * preview graph, then a description box with its name, kind icon and usage
 * count, and an optional management menu.
 */
export const StyleTile = (props: StyleTileProps): React.ReactElement => {
  const {
    name,
    visualStyle,
    dependencies,
    selected,
    provenance,
    actions,
    usageCount,
    favorite,
    builtin,
    testId,
    onToggleFavorite,
    onClick,
  } = props

  const tileRef = useRef<HTMLDivElement>(null)
  const hasBeenVisible = useHasBeenVisible(tileRef)
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)
  // Gated on visibility: a grid of tiles should not render thumbnails nobody
  // has scrolled to.
  const { dataUrl: thumbnail, failed: thumbnailFailed } = useStyleThumbnail(
    visualStyle,
    dependencies,
    hasBeenVisible,
  )

  return (
    <Box
      ref={tileRef}
      data-testid={testId}
      onClick={onClick}
      role="gridcell"
      aria-selected={selected}
      tabIndex={0}
      onKeyDown={(e) => {
        // Only when the tile itself has focus. Enter on the menu IconButton
        // inside fires that button AND bubbles here, so without this guard
        // opening the menu also applied the style.
        if (e.target !== e.currentTarget) {
          return
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onClick()
        }
      }}
      sx={{
        position: 'relative',
        // The description box takes what the thumbnail leaves of the row
        display: 'flex',
        flexDirection: 'column',
        border: (theme) =>
          `1px solid ${selected ? theme.palette.primary.main : theme.palette.text.disabled}`,
        outline: (theme) =>
          selected ? `2px solid ${theme.palette.primary.main}` : 'none',
        boxShadow: selected ? 4 : 'none',
        borderRadius: 1,
        cursor: 'pointer',
        overflow: 'hidden',
        '&:hover': { borderColor: 'text.primary' },
        '&:hover .style-tile-menu': { opacity: 1 },
        '&:focus-visible': {
          outline: (theme) => `2px solid ${theme.palette.primary.main}`,
          // Off the border, or focus would look the same as selection
          outlineOffset: 2,
        },
      }}
    >
      <Box
        sx={{
          position: 'relative',
          height: THUMBNAIL_HEIGHT,
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          // The thumbnail's own background, so a letterboxed thumbnail leaves
          // no visible band
          backgroundColor: previewBackgroundColor(visualStyle),
        }}
      >
        {thumbnail !== undefined ? (
          <Box
            component="img"
            src={thumbnail}
            alt=""
            data-testid={`${testId}-thumbnail`}
            sx={{
              width: '100%',
              height: '100%',
              display: 'block',
              objectFit: 'contain',
            }}
          />
        ) : thumbnailFailed ? (
          // A spinner here would never stop: the render already gave up. The
          // tile stays selectable — only its preview is missing.
          <BrokenImageIcon
            fontSize="small"
            color="disabled"
            data-testid={`${testId}-preview-failed`}
            titleAccess="Preview unavailable"
          />
        ) : (
          <CircularProgress size={20} data-testid={`${testId}-loading`} />
        )}
      </Box>

      {selected && (
        <CheckCircleIcon
          color="primary"
          fontSize="small"
          data-testid={`${testId}-selected-badge`}
          // A badge as well as the border: selection must not rest on colour
          // alone.
          sx={{
            position: 'absolute',
            top: 4,
            left: 4,
            backgroundColor: 'background.paper',
            borderRadius: '50%',
          }}
        />
      )}

      {actions !== undefined && actions.length > 0 && (
        <>
          <IconButton
            className="style-tile-menu"
            size="small"
            // Icon-only, so it has no text to name it: screen readers announced
            // it as an unlabelled button.
            aria-label={`Actions for style "${name}"`}
            data-testid={`${testId}-menu-button`}
            onClick={(e) => {
              // Or the tile's own onClick would apply the style as a side
              // effect of opening its menu.
              e.stopPropagation()
              setMenuAnchor(e.currentTarget)
            }}
            sx={{
              position: 'absolute',
              top: 2,
              right: 2,
              opacity: 0,
              backgroundColor: 'background.paper',
              '&:hover': { backgroundColor: 'background.paper' },
              // Keyboard users never trigger :hover, so focus must reveal it
              // too or the actions are unreachable without a mouse.
              '&:focus-visible': { opacity: 1 },
            }}
          >
            <MoreVertIcon fontSize="small" />
          </IconButton>
          <Menu
            anchorEl={menuAnchor}
            open={menuAnchor !== null}
            onClose={() => setMenuAnchor(null)}
            onClick={(e) => e.stopPropagation()}
          >
            {/* A list, not fragments: Menu looks at its direct children to
                choose the item that gets the focus */}
            {actions.flatMap((action) => [
              action.divider === true && (
                <Divider key={`${action.id}-divider`} />
              ),
              <MenuItem
                key={action.id}
                disabled={action.disabled}
                {...(action.checked !== undefined && {
                  role: 'menuitemcheckbox',
                  'aria-checked': action.checked,
                })}
                data-testid={`${testId}-action-${action.id}`}
                onClick={() => {
                  setMenuAnchor(null)
                  action.onSelect()
                }}
              >
                <ListItemIcon>{action.icon}</ListItemIcon>
                <ListItemText>{action.label}</ListItemText>
              </MenuItem>,
            ])}
          </Menu>
        </>
      )}

      <Box
        sx={{
          flexGrow: 1,
          display: 'flex',
          gap: 0.5,
          px: 0.75,
          py: 0.5,
          borderTop: (theme) => `1px solid ${theme.palette.divider}`,
        }}
      >
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Box
            sx={{
              display: 'flex',
              // Not centered: the icon stays put when the name takes two lines
              alignItems: 'flex-start',
              gap: 0.5,
              minHeight: 20,
            }}
          >
            {builtin === true ? (
              <BuiltinLock testId={`${testId}-builtin-lock`} />
            ) : (
              <FavoriteButton
                favorite={favorite === true}
                testId={`${testId}-favorite-star`}
                onToggle={onToggleFavorite}
              />
            )}
            {/* Full name in a tooltip: style names are long and share prefixes,
                and a clipped label is how Desktop makes two different styles
                look identical. */}
            <Tooltip
              title={
                provenance === undefined ? name : `${name} — ${provenance}`
              }
            >
              <Typography
                variant="caption"
                data-testid={`${testId}-name`}
                sx={{
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  overflowWrap: 'anywhere',
                  lineHeight: 1.25,
                  // Centers the first line (1.25em) on the icon (1.25rem)
                  pt: 'calc((1.25rem - 1.25em) / 2)',
                }}
              >
                {name}
              </Typography>
            </Tooltip>
          </Box>
          {provenance !== undefined && (
            <Typography
              variant="caption"
              data-testid={`${testId}-provenance`}
              sx={{
                display: 'block',
                color: 'text.secondary',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                fontSize: 10,
                // Under the name, past the kind icon (20px) and its gap
                ml: 3,
              }}
            >
              {provenance}
            </Typography>
          )}
        </Box>
        {usageCount !== undefined && usageCount > 0 && (
          <UsageBadge count={usageCount} testId={`${testId}-usage-badge`} />
        )}
      </Box>
    </Box>
  )
}
