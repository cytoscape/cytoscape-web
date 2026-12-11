import ClearIcon from '@mui/icons-material/Clear'
import RefreshIcon from '@mui/icons-material/Refresh'
import SettingsIcon from '@mui/icons-material/Settings'
import UploadFileIcon from '@mui/icons-material/UploadFile'
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Collapse,
  DialogActions,
  DialogContent,
  IconButton,
  Link,
  Tab,
  Tabs,
  TextField,
  Theme,
  Tooltip,
  Typography,
  useTheme,
} from '@mui/material'
import { useContext, useRef, useState } from 'react'

import {
  DEFAULT_MANIFEST_URL,
  EXTERNAL_APPS_ENABLED,
} from '../../app-api/constants'
import { CyDialog } from '@/components/CyDialog'
import { AppConfigContext } from '../../AppConfigContext'

import { useAppStore } from '../../data/hooks/stores/AppStore'
import { logApp } from '../../debug'
import { AppType } from '../../models/AppModel/AppType'
import { appInstallMessage } from '../../models/AppModel/impl/appInstallMessage'
import {
  invalidRootMessage,
  normalizeServiceAppUrl,
  resolveRootMenu,
} from '../../models/AppModel/impl'
import { AppListPanel } from './AppListPanel'
import { useAppManagerCommands } from './AppManagerCommandsContext'
import { classifyInstallPayload } from './install/classifyInstallPayload'
import {
  isAllowedOrigin,
  validateManifestUrl,
  isHostCompatible,
} from './install/installGate'
import { parseManifest } from '@/models/AppModel/impl/parseManifest'
import { ServiceListPanel } from './ServiceListPanel'

interface AppSettingsDialogProps {
  openDialog: boolean
  setOpenDialog: (open: boolean) => void
}

/**
 * Apps > Manage Apps.
 *
 * The App menu keeps this dialog mounted and only toggles `openDialog`, so the
 * dialog is re-created (by key) on every open: it starts on the Apps tab with
 * the Advanced section hidden and every URL field empty, and nothing typed
 * before Close comes back. The key is stable while closing, so the exit
 * transition still plays.
 */
export const AppSettingsDialog = (props: AppSettingsDialogProps) => {
  const [wasOpen, setWasOpen] = useState(props.openDialog)
  const [formKey, setFormKey] = useState(0)
  if (props.openDialog !== wasOpen) {
    setWasOpen(props.openDialog)
    if (props.openDialog) {
      setFormKey(formKey + 1)
    }
  }

  return <AppSettingsDialogContent key={formKey} {...props} />
}

/**
 * The dialog itself. Kept as one component so the Close button stays inside
 * the CyDialog block, where the dismissal policy test looks for it.
 */
const AppSettingsDialogContent = ({
  openDialog,
  setOpenDialog,
}: AppSettingsDialogProps) => {
  const theme: Theme = useTheme()
  const { setManifestSource, refreshCatalog, installApp } =
    useAppManagerCommands()
  const currentSource = useAppStore((state) => state.manifestSource)
  const addService = useAppStore((state) => state.addService)
  const { appInstallAllowedOrigins, allowsLocalhostAppsOn } =
    useContext(AppConfigContext)

  const [tabIndex, setTabIndex] = useState(0)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [urlInput, setUrlInput] = useState('')
  const [urlError, setUrlError] = useState<string | undefined>()
  const [fileError, setFileError] = useState<string | undefined>()
  const [refreshing, setRefreshing] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewContent, setPreviewContent] = useState('')
  const [previewTitle, setPreviewTitle] = useState('')
  const [installUrl, setInstallUrl] = useState('')
  const [installError, setInstallError] = useState<string | undefined>()
  const [installWarning, setInstallWarning] = useState<string | undefined>()
  // Set when Install from URL kept the installed version (§7.5), so a cleared
  // field does not read as the offered version being installed.
  const [installNotice, setInstallNotice] = useState<string | undefined>()
  const [installing, setInstalling] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  /**
   * Add a service app found by Install from URL. `addService` fetches the
   * endpoint again: it owns the ServiceApp shape and its persistence, the same
   * trade `installConfirmedApps` makes for `?installApp=`.
   */
  const addServiceFromUrl = async (url: string): Promise<void> => {
    const serviceUrl = normalizeServiceAppUrl(url)
    // Re-registering overwrites the stored ServiceApp and discards the
    // parameter values the user set on it.
    if (useAppStore.getState().serviceApps[serviceUrl] !== undefined) {
      setInstallError(`This service is already added: ${serviceUrl}`)
      return
    }
    try {
      await addService(serviceUrl)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setInstallError(`The service could not be added: ${message}`)
      logApp.warn('[AppSettingsDialog]: Add service from URL failed:', err)
      return
    }
    // An unrecognized menu root still registers, under the default menu.
    const added = useAppStore.getState().serviceApps[serviceUrl]
    const resolution = resolveRootMenu(added?.cyWebMenuItem?.root)
    if (added !== undefined && !resolution.valid) {
      setInstallWarning(invalidRootMessage(resolution.requested))
    }
    setInstallUrl('')
    setTabIndex(1)
  }

  /**
   * Install from URL (§12.8, #827). One field for both app kinds: the fetched
   * payload decides whether the URL is a React app manifest or a service app
   * endpoint, through the same classifier as `?installApp=`. React apps pass
   * the trust-boundary gates inline, so errors show in place rather than as a
   * toast, and arrive inactive. Service apps have no origin gate.
   */
  const handleInstallFromUrl = async (): Promise<void> => {
    const url = installUrl.trim()
    if (url === '') return
    setInstallError(undefined)
    setInstallWarning(undefined)
    setInstallNotice(undefined)
    setInstalling(true)
    try {
      const response = await fetch(url)
      if (!response.ok) {
        setInstallError(
          `The URL could not be fetched (HTTP ${response.status}).`,
        )
        return
      }
      // Parsed separately from the fetch so a non-JSON body reports what it is
      // rather than surfacing a raw SyntaxError. Pasting a remoteEntry.js URL
      // here is the common mistake, and it lands exactly on this branch (#719).
      let data: unknown
      try {
        data = await response.json()
      } catch {
        setInstallError(
          'That URL did not return JSON. Enter the app manifest URL, not the remoteEntry.js URL.',
        )
        return
      }
      const classified = classifyInstallPayload(data)
      if (classified === undefined) {
        setInstallError(
          'That URL is neither a Cytoscape Web app manifest nor a service app.',
        )
        return
      }
      if (classified.type === AppType.Service) {
        await addServiceFromUrl(url)
        return
      }
      const { entry } = classified
      if (
        !isAllowedOrigin(
          entry.url,
          appInstallAllowedOrigins,
          allowsLocalhostAppsOn,
        )
      ) {
        setInstallError('The app URL is not from an allowed origin')
        return
      }
      if (!isHostCompatible(entry.compatibleHostVersions)) {
        setInstallError('The app is not compatible with this host version')
        return
      }
      const outcome = await installApp(entry, { activate: false })
      setInstallUrl('')
      if (
        outcome.kind === 'same' ||
        outcome.kind === 'older' ||
        outcome.kind === 'incompatible'
      ) {
        setInstallNotice(appInstallMessage(entry.name ?? entry.id, outcome))
      }
    } catch (err) {
      // Anything left is a transport failure — a bad hostname, DNS, CORS, or
      // an offline network. `fetch` reports all of them as "Failed to fetch",
      // which alone tells the user nothing about what to change.
      setInstallError(
        'The URL could not be fetched. Check it and your connection.',
      )
      logApp.warn('[AppSettingsDialog]: Install from URL failed:', err)
    } finally {
      setInstalling(false)
    }
  }

  const handleSetCustomUrl = (): void => {
    if (!EXTERNAL_APPS_ENABLED) return

    const error = validateManifestUrl(urlInput, allowsLocalhostAppsOn)
    if (error !== undefined) {
      setUrlError(error)
      return
    }
    const resolved = new URL(urlInput, window.location.origin).href
    setManifestSource({ type: 'url', url: resolved })
    setUrlError(undefined)
    void refreshCatalog()
  }

  const handleClearSource = (): void => {
    if (!EXTERNAL_APPS_ENABLED) return

    setManifestSource(undefined)
    setUrlInput('')
    setUrlError(undefined)
    setFileError(undefined)
    void refreshCatalog()
  }

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>): void => {
    if (!EXTERNAL_APPS_ENABLED) return

    const file = e.target.files?.[0]
    if (file === undefined) return

    const reader = new FileReader()
    reader.onload = (ev) => {
      const content = ev.target?.result as string
      try {
        const data = JSON.parse(content)
        const entries = parseManifest(data)
        if (entries.length === 0) {
          setFileError('No valid entries found in manifest file')
          return
        }
        setManifestSource({ type: 'inline', content })
        setFileError(undefined)
        void refreshCatalog()
      } catch (err) {
        setFileError('Failed to parse manifest file')
        logApp.warn(
          '[AppSettingsDialog]: Failed to parse uploaded manifest:',
          err,
        )
      }
    }
    reader.readAsText(file)
    // Reset file input so re-uploading the same file triggers onChange
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const sourceLabel =
    currentSource === undefined
      ? 'Default (apps.json)'
      : currentSource.type === 'url'
        ? currentSource.url
        : 'Uploaded file'

  const handleSourceClick = (): void => {
    if (!EXTERNAL_APPS_ENABLED) {
      setPreviewTitle('External Apps Disabled')
      setPreviewContent(
        'This standalone build does not load external app manifests or remote plugins.',
      )
      setPreviewOpen(true)
      return
    }

    if (currentSource?.type === 'inline') {
      try {
        setPreviewContent(
          JSON.stringify(JSON.parse(currentSource.content), null, 2),
        )
      } catch {
        setPreviewContent(currentSource.content)
      }
      setPreviewTitle('Uploaded Manifest')
      setPreviewOpen(true)
      return
    }

    const url =
      currentSource === undefined ? DEFAULT_MANIFEST_URL : currentSource.url

    setPreviewTitle(url)
    setPreviewContent('Loading...')
    setPreviewOpen(true)

    fetch(url)
      .then((res) => res.json())
      .then((data) => setPreviewContent(JSON.stringify(data, null, 2)))
      .catch(() => setPreviewContent('Failed to load manifest.'))
  }

  return (
    <CyDialog
      data-testid="app-settings-dialog"
      open={openDialog}
      maxWidth="sm"
      fullWidth
      PaperProps={{
        sx: { minHeight: 480 },
      }}
    >
      <Box sx={{ borderBottom: 1, borderColor: 'divider', px: 3, pt: 1 }}>
        <Tabs
          value={tabIndex}
          onChange={(_, v) => setTabIndex(v)}
          variant="fullWidth"
        >
          <Tab label="Apps" />
          <Tab label="Service Apps" />
        </Tabs>
      </Box>

      <DialogContent sx={{ pt: 2, pb: 1 }}>
        {/* Issue #827: one field for both app kinds, shown on both tabs, so
            the user does not have to know which kind of app the URL serves. */}
        <Box
          sx={{
            mb: 2,
            p: 1.5,
            border: `1px solid ${theme.palette.divider}`,
            borderRadius: 1,
          }}
        >
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            Install from URL
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
            <TextField
              size="small"
              label="App manifest or service URL"
              value={installUrl}
              onChange={(e) => {
                setInstallUrl(e.target.value)
                setInstallError(undefined)
                setInstallWarning(undefined)
                setInstallNotice(undefined)
              }}
              error={installError !== undefined}
              helperText={installError}
              fullWidth
              inputProps={{ 'data-testid': 'install-from-url-input' }}
            />
            <Button
              variant="contained"
              size="small"
              data-testid="install-from-url-button"
              onClick={() => void handleInstallFromUrl()}
              disabled={installUrl.trim() === '' || installing}
              startIcon={
                installing ? <CircularProgress size={16} /> : undefined
              }
              sx={{ whiteSpace: 'nowrap', height: 40 }}
            >
              Install
            </Button>
          </Box>
          {installWarning !== undefined && (
            <Alert severity="warning" sx={{ mt: 1 }}>
              {installWarning}
            </Alert>
          )}
          {installNotice !== undefined && (
            <Alert
              severity="info"
              sx={{ mt: 1 }}
              data-testid="install-from-url-notice"
            >
              {installNotice}
            </Alert>
          )}
        </Box>

        {tabIndex === 0 && (
          <Box>
            <AppListPanel />

            {/* Issue #703: the manifest editor is a developer tool. It hides
                behind the footer's Advanced button so first-time users only
                see the catalog and Install from URL. */}
            <Collapse in={advancedOpen} unmountOnExit>
              <Box
                data-testid="app-settings-advanced-section"
                sx={{
                  mt: 2,
                  p: 1.5,
                  border: `1px solid ${theme.palette.divider}`,
                  borderRadius: 1,
                }}
              >
                <Alert severity="warning" sx={{ mb: 1.5 }}>
                  For developers and advanced users only. A custom manifest
                  replaces the App Store catalog — only use sources you trust.
                </Alert>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>
                  Manifest Source
                </Typography>
                {!EXTERNAL_APPS_ENABLED && (
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ mb: 1.5 }}
                  >
                    External app loading is disabled in this standalone build.
                  </Typography>
                )}
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1,
                    mb: 1.5,
                    p: 1,
                    bgcolor: 'action.hover',
                    borderRadius: 1,
                  }}
                >
                  <Link
                    component="button"
                    variant="body2"
                    onClick={handleSourceClick}
                    sx={{
                      flexGrow: 1,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      textAlign: 'left',
                      cursor: 'pointer',
                    }}
                  >
                    {EXTERNAL_APPS_ENABLED ? sourceLabel : 'Standalone build'}
                  </Link>
                  {currentSource !== undefined && (
                    <Tooltip title="Reset to default">
                      <IconButton
                        size="small"
                        onClick={handleClearSource}
                        disabled={!EXTERNAL_APPS_ENABLED}
                      >
                        <ClearIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                </Box>

                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 1,
                  }}
                >
                  <TextField
                    size="small"
                    label="Custom manifest URL"
                    value={urlInput}
                    disabled={!EXTERNAL_APPS_ENABLED}
                    onChange={(e) => {
                      setUrlInput(e.target.value)
                      setUrlError(undefined)
                    }}
                    error={urlError !== undefined}
                    helperText={urlError}
                    fullWidth
                  />
                  <Button
                    variant="outlined"
                    size="small"
                    onClick={handleSetCustomUrl}
                    disabled={!EXTERNAL_APPS_ENABLED || urlInput.trim() === ''}
                    sx={{ whiteSpace: 'nowrap', height: 40 }}
                  >
                    Apply
                  </Button>
                  <Tooltip title="Upload manifest file">
                    <IconButton
                      size="small"
                      disabled={!EXTERNAL_APPS_ENABLED}
                      onClick={() => fileInputRef.current?.click()}
                      sx={{
                        height: 40,
                        width: 40,
                        border: 1,
                        borderColor: 'divider',
                        borderRadius: 1,
                      }}
                    >
                      <UploadFileIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json"
                    style={{ display: 'none' }}
                    disabled={!EXTERNAL_APPS_ENABLED}
                    onChange={handleFileUpload}
                  />
                </Box>
                {fileError !== undefined && (
                  <Typography variant="caption" color="error" sx={{ mt: 0.5 }}>
                    {fileError}
                  </Typography>
                )}
              </Box>
            </Collapse>
          </Box>
        )}

        {tabIndex === 1 && <ServiceListPanel />}
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 1.5 }}>
        {tabIndex === 0 && (
          <Button
            data-testid="app-settings-advanced-button"
            variant="text"
            color="inherit"
            startIcon={<SettingsIcon />}
            onClick={() => setAdvancedOpen((open) => !open)}
            sx={{ mr: 'auto', color: 'text.secondary' }}
          >
            {advancedOpen ? 'Hide advanced' : 'Advanced'}
          </Button>
        )}
        <Button
          data-testid="app-settings-refresh-button"
          variant="outlined"
          disabled={!EXTERNAL_APPS_ENABLED || refreshing}
          startIcon={
            refreshing ? <CircularProgress size={16} /> : <RefreshIcon />
          }
          onClick={() => {
            setRefreshing(true)
            refreshCatalog().finally(() => setRefreshing(false))
          }}
        >
          Refresh
        </Button>
        <Button
          data-testid="app-settings-dialog-close-button"
          variant="contained"
          onClick={() => setOpenDialog(false)}
        >
          Close
        </Button>
      </DialogActions>

      <CyDialog open={previewOpen} maxWidth="sm" fullWidth>
        <DialogContent>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            {previewTitle}
          </Typography>
          <Box
            component="pre"
            sx={{
              p: 1.5,
              bgcolor: 'action.hover',
              borderRadius: 1,
              overflow: 'auto',
              maxHeight: 400,
              fontSize: '0.8rem',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              m: 0,
            }}
          >
            {previewContent}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPreviewOpen(false)}>Close</Button>
        </DialogActions>
      </CyDialog>
    </CyDialog>
  )
}
