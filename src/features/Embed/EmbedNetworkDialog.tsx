import CheckIcon from '@mui/icons-material/Check'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import OpenInNewIcon from '@mui/icons-material/OpenInNew'
import {
  Alert,
  Box,
  Button,
  Checkbox,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  FormControlLabel,
  FormLabel,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import {
  type InputHTMLAttributes,
  ReactElement,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { AppConfigContext } from '@/AppConfigContext'
import { CyDialog } from '@/components/CyDialog'
import { DialogCloseButton } from '@/components/DialogCloseButton'
import { getNdexAccessKey } from '@/data/external-api/ndex/accessKeys'
import { useMessageStore } from '@/data/hooks/stores/MessageStore'
import { useNetworkSummaryStore } from '@/data/hooks/stores/NetworkSummaryStore'
import { useUiStateStore } from '@/data/hooks/stores/UiStateStore'
import { useViewModelStore } from '@/data/hooks/stores/ViewModelStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { logUi } from '@/debug'
import { isHCX } from '@/features/HierarchyViewer/utils/hierarchyUtil'
import { getSubNetworkId } from '@/features/HierarchyViewer/utils/subnetworkQueryUtil'
import { IdType } from '@/models/IdType'
import { MessageSeverity } from '@/models/MessageModel'
import { fitsNetworkSizeLimits } from '@/models/NetworkSummaryModel/impl/networkSizeLimit'
import { CELL_VIEW_TAB_INDEX, TREE_VIEW_TAB_INDEX } from './embedParams'
import {
  buildEmbedIframeHtml,
  buildEmbedUrl,
  DEFAULT_EMBED_HEIGHT,
  DEFAULT_EMBED_WIDTH,
  isValidEmbedDimension,
  MAX_EMBED_SELECTED_IDS,
} from './embedSnippet'

const NONE: IdType[] = []

type OutputFormat = 'iframe' | 'url'
type SizePreset = 'small' | 'medium' | 'large' | 'custom'

const SIZE_PRESETS: Record<
  Exclude<SizePreset, 'custom'>,
  { label: string; width: string; height: string }
> = {
  small: { label: 'Small', width: '100%', height: '400' },
  medium: {
    label: 'Medium',
    width: DEFAULT_EMBED_WIDTH,
    height: DEFAULT_EMBED_HEIGHT,
  },
  large: { label: 'Large', width: '100%', height: '800' },
}

const PREVIEW_MIN_HEIGHT = 200
const PREVIEW_DEFAULT_HEIGHT = 330
const PREVIEW_MAX_HEIGHT = 480
const PREVIEW_HEIGHT_SCALE = 0.55

/**
 * Scales the chosen embed height into a dialog-safe preview height so Small,
 * Medium, Large, and Custom sizes visibly change the preview without
 * overflowing the viewport.
 */
const previewHeightFor = (height: string): number => {
  const trimmed = height.trim()
  if (!isValidEmbedDimension(trimmed) || trimmed.endsWith('%')) {
    return PREVIEW_DEFAULT_HEIGHT
  }
  const px = Number.parseInt(trimmed, 10)
  return Math.max(
    PREVIEW_MIN_HEIGHT,
    Math.min(PREVIEW_MAX_HEIGHT, Math.round(px * PREVIEW_HEIGHT_SCALE)),
  )
}

const formatDimensionLabel = (value: string, fallback: string): string => {
  const effective = isValidEmbedDimension(value) ? value.trim() : fallback
  return /^\d+$/.test(effective) ? `${effective}px` : effective
}

const formatSelectionLabel = (
  isHierarchy: boolean,
  selectedNodes: IdType[],
  selectedEdges: IdType[],
  subnetworkNodeIds: IdType[],
): string => {
  if (isHierarchy) {
    return subnetworkNodeIds.length > 0
      ? `Include selected subsystem (+ ${subnetworkNodeIds.length} ${subnetworkNodeIds.length === 1 ? 'node' : 'nodes'})`
      : 'Include selected subsystem'
  }
  const parts: string[] = []
  if (selectedNodes.length > 0) {
    parts.push(
      `${selectedNodes.length} ${selectedNodes.length === 1 ? 'node' : 'nodes'}`,
    )
  }
  if (selectedEdges.length > 0) {
    parts.push(
      `${selectedEdges.length} ${selectedEdges.length === 1 ? 'edge' : 'edges'}`,
    )
  }
  return `Include current selection (${parts.join(', ')})`
}

export interface EmbedNetworkDialogProps {
  open: boolean
  onClose: () => void
  networkId: IdType
}

const EmbedNetworkDialogBody = ({
  onClose,
  networkId,
}: Omit<EmbedNetworkDialogProps, 'open'>): ReactElement => {
  const {
    urlBaseName,
    maxEdgeCountThreshold,
    maxNetworkElementsThreshold,
    maxNetworkFileSize,
  } = useContext(AppConfigContext)
  const addMessage = useMessageStore((state) => state.addMessage)
  const summary = useNetworkSummaryStore((state) => state.summaries[networkId])
  const isModified = useWorkspaceStore(
    (state) => state.workspace.networkModified[networkId] === true,
  )
  const selectedNodes = useViewModelStore(
    (state) => state.getViewModel(networkId)?.selectedNodes ?? NONE,
  )
  const selectedEdges = useViewModelStore(
    (state) => state.getViewModel(networkId)?.selectedEdges ?? NONE,
  )
  const isHierarchy = summary !== undefined && isHCX(summary)
  const subsystemId: IdType | undefined = isHierarchy
    ? selectedNodes[0]
    : undefined
  const subnetworkNodeIds = useViewModelStore((state) =>
    subsystemId === undefined
      ? NONE
      : (state.getViewModel(getSubNetworkId(networkId, subsystemId))
          ?.selectedNodes ?? NONE),
  )
  const currentTab = useUiStateStore(
    (state) => state.ui.networkViewUi.activeTabIndex,
  )
  const knownAccessKey = getNdexAccessKey(networkId)

  const hasSelection = isHierarchy
    ? subsystemId !== undefined
    : selectedNodes.length > 0 || selectedEdges.length > 0

  const [format, setFormat] = useState<OutputFormat>('iframe')
  const [sizePreset, setSizePreset] = useState<SizePreset>('medium')
  const [width, setWidth] = useState<string>(DEFAULT_EMBED_WIDTH)
  const [height, setHeight] = useState<string>(DEFAULT_EMBED_HEIGHT)
  const [includeSelection, setIncludeSelection] =
    useState<boolean>(hasSelection)
  const [networkViewTab, setNetworkViewTab] = useState<number>(
    currentTab === TREE_VIEW_TAB_INDEX
      ? TREE_VIEW_TAB_INDEX
      : CELL_VIEW_TAB_INDEX,
  )
  const [includeAccessKey, setIncludeAccessKey] = useState<boolean>(
    knownAccessKey !== undefined,
  )
  const [copied, setCopied] = useState<boolean>(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const widthValid = isValidEmbedDimension(width)
  const heightValid = isValidEmbedDimension(height)

  const exceedsSizeLimit =
    summary !== undefined &&
    !fitsNetworkSizeLimits(summary, {
      maxEdgeCountThreshold,
      maxNetworkElementsThreshold,
      maxNetworkFileSize,
    })

  const effectiveAccessKey =
    includeAccessKey && knownAccessKey !== undefined
      ? knownAccessKey
      : undefined

  const isPrivateWithoutKey =
    summary?.visibility === 'PRIVATE' && effectiveAccessKey === undefined

  const selectionTooLarge =
    includeSelection &&
    (isHierarchy
      ? subnetworkNodeIds.length > MAX_EMBED_SELECTED_IDS
      : selectedNodes.length > MAX_EMBED_SELECTED_IDS ||
        selectedEdges.length > MAX_EMBED_SELECTED_IDS)

  const embedUrl = useMemo(
    () =>
      buildEmbedUrl(window.location.origin, urlBaseName, networkId, {
        ...(includeSelection
          ? isHierarchy
            ? { subsystemId, subnetworkNodeIds }
            : { selectedNodes, selectedEdges }
          : {}),
        ...(isHierarchy ? { networkViewTab } : {}),
        accessKey: effectiveAccessKey,
      }),
    [
      urlBaseName,
      networkId,
      includeSelection,
      isHierarchy,
      subsystemId,
      subnetworkNodeIds,
      selectedNodes,
      selectedEdges,
      networkViewTab,
      effectiveAccessKey,
    ],
  )

  const iframeHtml = useMemo(
    () =>
      buildEmbedIframeHtml(embedUrl, {
        width,
        height,
        title: summary?.name,
      }),
    [embedUrl, width, height, summary?.name],
  )

  const outputText = format === 'iframe' ? iframeHtml : embedUrl
  const previewHeight = previewHeightFor(height)
  const previewDimensions = `${formatDimensionLabel(width, DEFAULT_EMBED_WIDTH)} × ${formatDimensionLabel(height, DEFAULT_EMBED_HEIGHT)}`

  const handleSizePresetChange = (
    _: unknown,
    next: SizePreset | null,
  ): void => {
    if (next === null) {
      return
    }
    setSizePreset(next)
    if (next !== 'custom') {
      setWidth(SIZE_PRESETS[next].width)
      setHeight(SIZE_PRESETS[next].height)
    }
  }

  const handleCopy = (): void => {
    const label = format === 'iframe' ? 'Embed code' : 'Embed URL'
    navigator.clipboard
      .writeText(outputText)
      .then(() => {
        setCopied(true)
        if (copyTimerRef.current !== null) {
          clearTimeout(copyTimerRef.current)
        }
        copyTimerRef.current = setTimeout(() => setCopied(false), 2000)
      })
      .catch((err) => {
        logUi.error(
          `[${EmbedNetworkDialog.name}]: Failed to copy ${label.toLowerCase()}`,
          err,
        )
        addMessage({
          message: `Failed to copy ${label.toLowerCase()}. Copy it manually from the box.`,
          duration: 4000,
          severity: MessageSeverity.ERROR,
        })
      })
  }

  return (
    <CyDialog
      open
      maxWidth="md"
      fullWidth
      aria-labelledby="embed-network-dialog-title"
      data-testid="embed-network-dialog"
    >
      <DialogCloseButton
        onClose={onClose}
        data-testid="embed-dialog-close-icon"
      />
      <DialogTitle
        id="embed-network-dialog-title"
        sx={{ pr: 6, pb: summary?.name ? 1.25 : 2 }}
      >
        Embed Network
        {summary?.name && (
          <Typography
            variant="body2"
            color="text.secondary"
            noWrap
            sx={{ mt: 0.25, fontWeight: 400 }}
          >
            {summary.name}
          </Typography>
        )}
      </DialogTitle>
      <DialogContent dividers sx={{ py: 2.5 }}>
        <Stack spacing={2}>
          {isModified && (
            <Alert severity="info" data-testid="embed-unsaved-warning">
              This network has unsaved changes. The embed shows the version
              saved on NDEx.
            </Alert>
          )}
          {isPrivateWithoutKey && (
            <Alert severity="warning" data-testid="embed-private-warning">
              This network is private on NDEx. Visitors cannot view it unless
              you make it public or open it with an NDEx share link key.
            </Alert>
          )}
          {exceedsSizeLimit && (
            <Alert severity="warning" data-testid="embed-size-warning">
              This network exceeds the display size limit. The embed will show a
              link to open it in Cytoscape Web.
            </Alert>
          )}

          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: '1.15fr auto 1fr' },
              gap: 2.5,
              alignItems: 'stretch',
            }}
          >
            {/* Left column: live iframe preview */}
            <Stack spacing={1}>
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  minHeight: 30,
                }}
              >
                <Typography
                  variant="subtitle2"
                  color="text.secondary"
                  data-testid="embed-preview-dimensions"
                >
                  Preview · {previewDimensions}
                </Typography>
              </Box>
              <Box
                data-testid="embed-preview-container"
                sx={{
                  height: previewHeight,
                  transition: 'height 150ms ease',
                  borderRadius: 1.5,
                  overflow: 'hidden',
                  border: (theme) => `1px solid ${theme.palette.divider}`,
                  boxShadow: (theme) =>
                    theme.palette.mode === 'dark'
                      ? '0 4px 16px rgba(0, 0, 0, 0.45)'
                      : '0 2px 10px rgba(0, 0, 0, 0.08)',
                  backgroundColor: (theme) => theme.palette.background.default,
                }}
              >
                <Box
                  component="iframe"
                  data-testid="embed-live-preview"
                  src={embedUrl}
                  title={summary?.name ?? 'Network embed preview'}
                  sx={{
                    width: '100%',
                    height: '100%',
                    border: 0,
                    display: 'block',
                  }}
                />
              </Box>
            </Stack>

            <Divider
              orientation="vertical"
              flexItem
              sx={{ display: { xs: 'none', md: 'block' } }}
            />

            {/* Right column: code output, embed options, and actions */}
            <Stack spacing={2} sx={{ height: '100%' }}>
              <Stack spacing={1}>
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1,
                    minHeight: 30,
                  }}
                >
                  <Typography variant="subtitle2" color="text.secondary">
                    {format === 'iframe' ? 'Embed code' : 'Embed URL'}
                  </Typography>
                  <ToggleButtonGroup
                    size="small"
                    exclusive
                    value={format}
                    onChange={(_, next: OutputFormat | null) => {
                      if (next !== null) {
                        setFormat(next)
                        setCopied(false)
                      }
                    }}
                    aria-label="Output format"
                  >
                    <ToggleButton
                      value="iframe"
                      data-testid="embed-format-iframe"
                      sx={{
                        px: 1.25,
                        py: 0.25,
                        fontSize: '0.75rem',
                        textTransform: 'none',
                      }}
                    >
                      Iframe
                    </ToggleButton>
                    <ToggleButton
                      value="url"
                      data-testid="embed-format-url"
                      sx={{
                        px: 1.25,
                        py: 0.25,
                        fontSize: '0.75rem',
                        textTransform: 'none',
                      }}
                    >
                      URL
                    </ToggleButton>
                  </ToggleButtonGroup>
                </Box>

                <TextField
                  multiline
                  minRows={format === 'iframe' ? 4 : 2}
                  maxRows={6}
                  fullWidth
                  value={outputText}
                  onFocus={(e) => e.target.select()}
                  InputProps={{
                    readOnly: true,
                    sx: {
                      fontFamily: 'monospace',
                      fontSize: '0.78rem',
                      lineHeight: 1.55,
                      borderRadius: 1.5,
                      backgroundColor: (theme) =>
                        theme.palette.mode === 'dark'
                          ? 'rgba(0, 0, 0, 0.28)'
                          : theme.palette.grey[100],
                    },
                  }}
                  inputProps={{
                    'data-testid': 'embed-iframe-code',
                    'aria-label':
                      format === 'iframe'
                        ? 'Embed iframe HTML code'
                        : 'Embed direct URL',
                  }}
                />
              </Stack>

              {format === 'iframe' && (
                <Stack spacing={1.25}>
                  <Typography variant="subtitle2" color="text.secondary">
                    Frame size
                  </Typography>
                  <ToggleButtonGroup
                    size="small"
                    exclusive
                    fullWidth
                    value={sizePreset}
                    onChange={handleSizePresetChange}
                    aria-label="Embed size preset"
                  >
                    <ToggleButton
                      value="small"
                      data-testid="embed-size-small"
                      sx={{
                        py: 0.5,
                        fontSize: '0.75rem',
                        textTransform: 'none',
                      }}
                    >
                      Small (400)
                    </ToggleButton>
                    <ToggleButton
                      value="medium"
                      data-testid="embed-size-medium"
                      sx={{
                        py: 0.5,
                        fontSize: '0.75rem',
                        textTransform: 'none',
                      }}
                    >
                      Medium (600)
                    </ToggleButton>
                    <ToggleButton
                      value="large"
                      data-testid="embed-size-large"
                      sx={{
                        py: 0.5,
                        fontSize: '0.75rem',
                        textTransform: 'none',
                      }}
                    >
                      Large (800)
                    </ToggleButton>
                    <ToggleButton
                      value="custom"
                      data-testid="embed-size-custom"
                      sx={{
                        py: 0.5,
                        fontSize: '0.75rem',
                        textTransform: 'none',
                      }}
                    >
                      Custom
                    </ToggleButton>
                  </ToggleButtonGroup>

                  {sizePreset === 'custom' && (
                    <Stack direction="row" spacing={1.5}>
                      <TextField
                        label="Width"
                        size="small"
                        value={width}
                        onChange={(e) => setWidth(e.target.value)}
                        error={!widthValid}
                        helperText={
                          widthValid ? undefined : 'Use px, %, or number'
                        }
                        inputProps={{ 'data-testid': 'embed-width-input' }}
                        sx={{ flex: 1 }}
                      />
                      <TextField
                        label="Height"
                        size="small"
                        value={height}
                        onChange={(e) => setHeight(e.target.value)}
                        error={!heightValid}
                        helperText={
                          heightValid ? undefined : 'Use px, %, or number'
                        }
                        inputProps={{ 'data-testid': 'embed-height-input' }}
                        sx={{ flex: 1 }}
                      />
                    </Stack>
                  )}
                </Stack>
              )}

              {(hasSelection ||
                knownAccessKey !== undefined ||
                isHierarchy) && (
                <Stack spacing={0.75}>
                  <Typography variant="subtitle2" color="text.secondary">
                    Options
                  </Typography>

                  {hasSelection && (
                    <>
                      <FormControlLabel
                        control={
                          <Checkbox
                            size="small"
                            checked={includeSelection}
                            onChange={(e) =>
                              setIncludeSelection(e.target.checked)
                            }
                            inputProps={
                              {
                                'data-testid':
                                  'embed-include-selection-checkbox',
                              } as InputHTMLAttributes<HTMLInputElement>
                            }
                          />
                        }
                        label={formatSelectionLabel(
                          isHierarchy,
                          selectedNodes,
                          selectedEdges,
                          subnetworkNodeIds,
                        )}
                      />
                      {selectionTooLarge && (
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ pl: 4 }}
                        >
                          Selections over {MAX_EMBED_SELECTED_IDS} elements are
                          omitted from the URL.
                        </Typography>
                      )}
                    </>
                  )}

                  {knownAccessKey !== undefined && (
                    <>
                      <FormControlLabel
                        control={
                          <Checkbox
                            size="small"
                            checked={includeAccessKey}
                            onChange={(e) =>
                              setIncludeAccessKey(e.target.checked)
                            }
                            inputProps={
                              {
                                'data-testid':
                                  'embed-include-accesskey-checkbox',
                              } as InputHTMLAttributes<HTMLInputElement>
                            }
                          />
                        }
                        label="Include NDEx access key"
                      />
                      {includeAccessKey && (
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          sx={{ pl: 4 }}
                        >
                          Anyone who reads the host page HTML can see this key.
                        </Typography>
                      )}
                    </>
                  )}

                  {isHierarchy && (
                    <FormControl sx={{ pt: 0.5 }}>
                      <FormLabel
                        id="embed-initial-tab-label"
                        sx={{ fontSize: '0.8125rem' }}
                      >
                        Initial view
                      </FormLabel>
                      <RadioGroup
                        row
                        aria-labelledby="embed-initial-tab-label"
                        value={String(networkViewTab)}
                        onChange={(e) =>
                          setNetworkViewTab(Number(e.target.value))
                        }
                      >
                        <FormControlLabel
                          value={String(CELL_VIEW_TAB_INDEX)}
                          control={<Radio size="small" />}
                          label="Cell View"
                        />
                        <FormControlLabel
                          value={String(TREE_VIEW_TAB_INDEX)}
                          control={<Radio size="small" />}
                          label="Tree View"
                        />
                      </RadioGroup>
                    </FormControl>
                  )}
                </Stack>
              )}

              <Stack spacing={1} sx={{ mt: 'auto', pt: 1 }}>
                <Button
                  fullWidth
                  variant="contained"
                  color={copied ? 'success' : 'primary'}
                  disabled={format === 'iframe' && (!widthValid || !heightValid)}
                  startIcon={
                    copied ? (
                      <CheckIcon fontSize="small" />
                    ) : (
                      <ContentCopyIcon fontSize="small" />
                    )
                  }
                  onClick={handleCopy}
                  data-testid="embed-copy-code-button"
                  sx={{ textTransform: 'none', py: 1, fontWeight: 600 }}
                >
                  {copied
                    ? 'Copied'
                    : format === 'iframe'
                      ? 'Copy Embed Code'
                      : 'Copy Embed URL'}
                </Button>
                <Button
                  fullWidth
                  size="small"
                  variant="outlined"
                  color="inherit"
                  href={embedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  endIcon={<OpenInNewIcon sx={{ fontSize: 15 }} />}
                  data-testid="embed-preview-link"
                  sx={{
                    textTransform: 'none',
                    borderColor: (theme) => theme.palette.divider,
                    color: (theme) => theme.palette.text.secondary,
                  }}
                >
                  Open Preview in New Tab
                </Button>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: 'block', textAlign: 'center' }}
                >
                  {format === 'iframe'
                    ? 'Paste into any HTML page, documentation site, or blog.'
                    : 'Direct read-only viewer link for this network.'}
                </Typography>
              </Stack>
            </Stack>
          </Box>
        </Stack>
      </DialogContent>
    </CyDialog>
  )
}

/**
 * Dialog that generates a copyable `<iframe>` snippet and embed URL for an
 * NDEx network, with a live preview. Mounts its body only while open so inputs
 * always seed from the current network state.
 */
export const EmbedNetworkDialog = ({
  open,
  onClose,
  networkId,
}: EmbedNetworkDialogProps): ReactElement | null => {
  if (!open) {
    return null
  }
  return <EmbedNetworkDialogBody onClose={onClose} networkId={networkId} />
}
