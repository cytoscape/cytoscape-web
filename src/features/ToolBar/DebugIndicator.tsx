import BugReportOutlinedIcon from '@mui/icons-material/BugReportOutlined'
import CheckIcon from '@mui/icons-material/Check'
import IconButton from '@mui/material/IconButton'
import ListItemIcon from '@mui/material/ListItemIcon'
import ListItemText from '@mui/material/ListItemText'
import ListSubheader from '@mui/material/ListSubheader'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Tooltip from '@mui/material/Tooltip'
import { useState } from 'react'

import { useDebugEnabled } from '@/data/hooks/useDebugEnabled'
import {
  RendererOverride,
  setRendererOverride,
  useRendererOverride,
} from '@/features/NetworkPanel/CyjsRenderer/rendererOverride'

const RENDERER_CHOICES: {
  value: RendererOverride
  label: string
  hint: string
}[] = [
  {
    value: 'auto',
    label: 'Automatic',
    hint: 'WebGL for large networks, canvas for the rest',
  },
  { value: 'webgl', label: 'WebGL', hint: 'Every network' },
  { value: 'canvas', label: 'Canvas', hint: 'Every network' },
  {
    value: 'zoom',
    label: 'By zoom',
    hint: 'Prototype: as Automatic, canvas when zoomed in to few elements',
  },
]

/**
 * Toolbar badge shown only while debug mode is on, so the otherwise silent
 * backtick toggle (see src/debug.ts) has visible feedback. A click opens
 * the debug menu: the renderer choice (rendererOverride.ts).
 */
export const DebugIndicator = (): JSX.Element | null => {
  const debugEnabled = useDebugEnabled()
  const renderer = useRendererOverride()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)

  if (!debugEnabled) {
    return null
  }

  return (
    <>
      <Tooltip title="Debug mode is on — click for debug options, press ` to turn it off">
        <IconButton
          size="small"
          aria-label="Debug options"
          aria-haspopup="menu"
          onClick={(event) => setAnchor(event.currentTarget)}
          sx={{ mr: 1, p: 0.25 }}
        >
          <BugReportOutlinedIcon
            data-testid="debug-indicator"
            sx={{ color: 'warning.main', fontSize: 18, opacity: 0.85 }}
          />
        </IconButton>
      </Tooltip>
      <Menu
        data-testid="debug-menu"
        anchorEl={anchor}
        open={anchor !== null}
        onClose={() => setAnchor(null)}
      >
        <ListSubheader sx={{ lineHeight: '32px' }}>Renderer</ListSubheader>
        {RENDERER_CHOICES.map(({ value, label, hint }) => (
          <MenuItem
            key={value}
            data-testid={`debug-menu-renderer-${value}`}
            role="menuitemradio"
            aria-checked={renderer === value}
            onClick={() => {
              setRendererOverride(value)
              setAnchor(null)
            }}
          >
            <ListItemIcon>
              {renderer === value ? <CheckIcon fontSize="small" /> : null}
            </ListItemIcon>
            <ListItemText primary={label} secondary={hint} />
          </MenuItem>
        ))}
      </Menu>
    </>
  )
}
