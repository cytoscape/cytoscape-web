import { Box, CircularProgress, Typography } from '@mui/material'

/**
 * Shown in place of a Style panel form that needs the network's node or edge
 * table while that table is not in the stores.
 *
 * A network can be current before its data has loaded: after a page reload a
 * workspace network has no tables until it is opened, and the load that brings
 * them in is asynchronous. A form that read the table regardless threw, and
 * the error boundary sent the whole app to the `/error` page.
 */
export const TableLoadingMessage = (props: {
  'data-testid': string
}): React.ReactElement => (
  <Box
    data-testid={props['data-testid']}
    role="status"
    sx={{
      display: 'flex',
      alignItems: 'center',
      gap: 1.5,
      width: '360px',
      p: 2,
    }}
  >
    <CircularProgress size={18} />
    <Typography variant="body2" color="text.secondary">
      Loading the network&apos;s table…
    </Typography>
  </Box>
)
