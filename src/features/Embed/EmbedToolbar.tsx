import { AppBar, Box, Toolbar, Tooltip, Typography } from '@mui/material'
import { ReactElement } from 'react'

import logo from '../../assets/cytoscape.svg'
import { SearchBox } from '../ToolBar/Search'
import { LINK_OUT_LABEL } from './EmbedMessage'

interface EmbedToolbarProps {
  networkName: string
  linkOutUrl: string
}

/**
 * The embed's chrome: network name and search along the top, and the
 * Cytoscape Web mark in the bottom-right corner that opens the network in the
 * editor. No menus, so none of their editing paths or keyboard shortcuts are
 * mounted.
 */
export const EmbedToolbar = ({
  networkName,
  linkOutUrl,
}: EmbedToolbarProps): ReactElement => (
  <>
    <AppBar position="static" sx={{ boxShadow: 'none' }}>
      <Toolbar
        data-testid="embed-toolbar"
        variant="dense"
        sx={{
          gap: 1,
          backgroundColor: (theme) =>
            theme.palette.mode === 'dark'
              ? theme.palette.background.default
              : theme.palette.grey[900],
          borderBottom: (theme) => `1px solid ${theme.palette.divider}`,
        }}
      >
        <Tooltip title={networkName}>
          <Typography
            data-testid="embed-network-name"
            variant="subtitle2"
            noWrap
            sx={{ minWidth: 0, flexShrink: 1 }}
          >
            {networkName}
          </Typography>
        </Tooltip>
        <Box sx={{ flexGrow: 1 }} />
        <SearchBox />
      </Toolbar>
    </AppBar>
    {/* "Open in Cytoscape Web": a dark pill in the bottom-right corner of the
        frame, shaped like a video embed's "Watch on" link. */}
    <Box
      component="a"
      data-testid="embed-link-out"
      href={linkOutUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={LINK_OUT_LABEL}
      title={LINK_OUT_LABEL}
      sx={{
        position: 'absolute',
        right: 12,
        bottom: 12,
        zIndex: 2,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '6px',
        height: 32,
        padding: '0 14px 0 12px',
        boxSizing: 'border-box',
        borderRadius: '999px',
        backgroundColor: 'rgba(23, 23, 23, 0.75)',
        color: '#fff',
        fontSize: '0.8125rem',
        textDecoration: 'none',
        whiteSpace: 'nowrap',
        transition: 'background-color 0.15s',
        '&:hover, &:focus-visible': {
          backgroundColor: 'rgba(23, 23, 23, 0.92)',
        },
        '& img': {
          display: 'block',
          width: 20,
          height: 20,
        },
        '@media (max-width: 480px)': {
          width: 32,
          padding: 0,
          '& .embed-brand-text': {
            display: 'none',
          },
        },
      }}
    >
      <Box component="span" className="embed-brand-text">
        Open in
      </Box>
      <img src={logo} alt="" />
      <Box
        component="span"
        className="embed-brand-text"
        sx={{ fontWeight: 700 }}
      >
        Cytoscape Web
      </Box>
    </Box>
  </>
)
