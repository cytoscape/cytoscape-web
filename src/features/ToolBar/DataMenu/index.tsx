import AddBoxOutlinedIcon from '@mui/icons-material/AddBoxOutlined'
import DownloadIcon from '@mui/icons-material/Download'
import UploadIcon from '@mui/icons-material/Upload'
import { ToolbarMenuItem as MenuItem } from '@/features/ToolBar/menuItemModel'
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react'

import { AppConfigContext } from '../../../AppConfigContext'
import { useCredentialStore } from '../../../data/hooks/stores/CredentialStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { useCytoscapeDesktopPermissionNotice } from '../../../data/hooks/useCytoscapeDesktopPermissionNotice'
import { useOpenNetworkInCytoscapeFromStores } from '../../../data/hooks/useOpenInCytoscapeDesktop'
import { useClearWorkspace } from '../../../data/hooks/useClearWorkspace'
import { useDeleteCyNetwork } from '../../../data/hooks/useDeleteCyNetwork'
import { RootMenu } from '../../../models/AppModel/RootMenu'
import { SubnetworkEdgeMode } from '../../../models/CyNetworkModel/impl/subnetwork'
import { useRemoveUnusedStylesOption } from '@/features/Workspace/useRemoveUnusedStylesOption'
import { ConfirmationDialog } from '../../ConfirmationDialog'
import { LazyDialogBoundary } from '@/features/LazyDialogBoundary'
import { CytoscapeDesktopPermissionDialog } from '../../CytoscapeDesktopPermissionDialog'
import { JoinTableToNetworkMenuItem } from '../../TableDataLoader/components/JoinTableToNetwork/JoinTableToNetworkMenuItem'
import { appendServiceMenuItems } from '../AppMenu/appendServiceMenuItems'
import { useServiceAppMenu } from '../AppMenu/useServiceAppMenu'
import { DropdownMenu } from '../DropdownMenu'
import { useMenuBarMenu } from '../MenuBar'

// Lazy: FileUpload pulls in the import pipeline (CX2/SIF parsing and the
// dropzone/dialog stack), which would otherwise ship with the eager toolbar
// chunk. Mounted after first open only.
const FileUpload = lazy(() =>
  import('@/features/ToolBar/FileUpload').then((m) => ({
    default: m.FileUpload,
  })),
)
// Lazy: keeps the export dialog out of the eager toolbar chunk, as the lazy
// wrapper around its menu row used to. Mounted after first open only.
const ExportImage = lazy(() =>
  import('./ExportNetworkToImage/ExportImage').then((m) => ({
    default: m.ExportImage,
  })),
)
// Lazy: keeps the CSV writer (papaparse) out of the eager toolbar chunk.
const ExportTable = lazy(() =>
  import('./ExportTableToFile/ExportTable').then((m) => ({
    default: m.ExportTable,
  })),
)
import { ClearWorkspaceMenuItem } from './ClearWorkspaceMenuItem'
import { CopyNetworkToNDExMenuItem } from './CopyNetworkToNDExMenuItem'
import { DownloadNetworkMenuItem } from './DownloadNetworkMenuItem'
import { DuplicateNetworkMenuItem } from './DuplicateNetworkMenuItem'
import { ExportImageMenuItem } from './ExportNetworkToImage/ExportNetworkToImageMenuItem'
import { ExportTableToFileMenuItem } from './ExportTableToFile/ExportTableToFileMenuItem'
import { UploadNetworkMenuItem } from './ImportNetworkFromFileMenuItem'
import { LoadDemoNetworksMenuItem } from './LoadDemoNetworksMenuItem'
import { LoadFromNdexDialog } from './LoadFromNdexDialog'
import { LoadFromNdexMenuItem } from './LoadFromNdexMenuItem'
import LoadWorkspaceDialog from './LoadWorkspaceDialog'
import { LoadWorkspaceMenuItem } from './LoadWorkspaceMenuItem'
import { NewEmptyNetworkMenuItem } from './NewEmptyNetworkMenuItem'
import { NewNetworkFromSelectionMenuItem } from './NewNetworkFromSelectionMenuItem'
import { useFileUploadDialogStore } from './store/fileUploadDialogStore'
import { useLoadFromNdexDialogStore } from './store/loadFromNdexDialogStore'
import { useSaveNetworkCopyToNDExFlow } from './useSaveNetworkCopyToNDExFlow'
import { useSaveNetworkToNDExFlow } from './useSaveNetworkToNDExFlow'
import { OpenNetworkInCytoscapeMenuItem } from './OpenNetworkInCytoscapeMenuItem'
import { RemoveAllNetworksMenuItem } from './RemoveAllNetworksMenuItem'
import { RemoveNetworkMenuItem } from './RemoveNetworkMenuItem'
import { SaveToNDExMenuItem } from './SaveToNDExMenuItem'
import { SaveWorkspaceToNDExMenuItem } from './SaveWorkspaceToNDEx'
import { SaveWorkspaceToNDExOverwriteMenuItem } from './SaveWorkspaceToNDExOverwrite'
import { WorkspaceNamingDialog } from './WorkspaceNamingDialog'

export const DataMenu = () => {
  const { open, setOpen } = useMenuBarMenu('data-menu')
  const [openWorkspaceDialog, setOpenWorkspaceDialog] = useState(false)
  const [openDeleteNetworkDialog, setOpenDeleteNetworkDialog] = useState(false)
  const [openDeleteAllNetworksDialog, setOpenDeleteAllNetworksDialog] =
    useState(false)
  const [openClearWorkspaceDialog, setOpenClearWorkspaceDialog] =
    useState(false)

  const handleClose = (): void => {
    setOpen(false)
  }

  const closeMenu = useCallback((): void => {
    setOpen(false)
  }, [setOpen])

  // Service apps whose cyWebMenuItem.root resolves to the Data menu.
  const { menuItems: serviceMenuItems, dialogs } = useServiceAppMenu(
    RootMenu.Data,
    closeMenu,
  )

  // NDEx dialog state lives in a store: the network search bar's NDEx
  // provider opens the same dialog (with a query to run) from outside
  // this menu.
  const openNdexDialog = useLoadFromNdexDialogStore((state) => state.isOpen)
  const ndexInitialQuery = useLoadFromNdexDialogStore(
    (state) => state.initialQuery,
  )
  const openNdexDialogAction = useLoadFromNdexDialogStore(
    (state) => state.openDialog,
  )
  const handleCloseNdexDialog = useLoadFromNdexDialogStore(
    (state) => state.closeDialog,
  )
  const handleOpenNdexDialog = (): void => {
    handleClose()
    openNdexDialogAction()
  }

  // Workspace loading handlers
  const handleOpenWorkspaceDialog = (): void => {
    handleClose()
    setOpenWorkspaceDialog(true)
  }
  const handleCloseWorkspaceDialog = (): void => {
    setOpenWorkspaceDialog(false)
  }

  // File upload dialog state lives in a store too: the empty-workspace
  // panel's "Import from file" opens the same dialog from the canvas (#651).
  // `hasOpened` is the mount latch for the lazy FileUpload dialog — it stays
  // true after the first open so the close animation still plays and
  // reopening is instant.
  const openFileUpload = useFileUploadDialogStore((state) => state.isOpen)
  const hasOpenedFileUpload = useFileUploadDialogStore(
    (state) => state.hasOpened,
  )
  const openFileUploadAction = useFileUploadDialogStore(
    (state) => state.openDialog,
  )
  const handleCloseFileUpload = useFileUploadDialogStore(
    (state) => state.closeDialog,
  )
  const handleOpenFileUpload = (): void => {
    handleClose()
    openFileUploadAction()
  }

  // Export image dialog. `hasOpenedExportImage` is the mount latch for the
  // lazy dialog, like `hasOpenedFileUpload`.
  const [openExportImage, setOpenExportImage] = useState(false)
  const [hasOpenedExportImage, setHasOpenedExportImage] = useState(false)
  const handleOpenExportImage = (): void => {
    handleClose()
    setHasOpenedExportImage(true)
    setOpenExportImage(true)
  }

  // Export table dialog, mounted only while open so every open starts from
  // the default options.
  const [openExportTable, setOpenExportTable] = useState(false)
  const handleOpenExportTable = (): void => {
    handleClose()
    setOpenExportTable(true)
  }

  // Open in Cytoscape Desktop: on first use, the permission notice explains
  // the browser's local-network prompt before anything reaches localhost.
  const workspaceNetworkIds = useWorkspaceStore(
    (state) => state.workspace.networkIds,
  )
  const currentNetworkId = useWorkspaceStore(
    (state) => state.workspace.currentNetworkId,
  )
  // "Also remove styles no other network uses" (#1060)
  const currentNetworkIds = useMemo(
    () => (currentNetworkId === '' ? [] : [currentNetworkId]),
    [currentNetworkId],
  )
  const removeCurrentNetworkStyles = useRemoveUnusedStylesOption(
    currentNetworkIds,
    openDeleteNetworkDialog,
  )
  const removeAllNetworkStyles = useRemoveUnusedStylesOption(
    workspaceNetworkIds,
    openDeleteAllNetworksDialog,
  )
  const openNetworkInCytoscape = useOpenNetworkInCytoscapeFromStores()
  const desktopNotice = useCytoscapeDesktopPermissionNotice()
  const handleOpenNetworkInCytoscape = (): void => {
    handleClose()
    desktopNotice.run(() => {
      void openNetworkInCytoscape(currentNetworkId)
    })
  }

  // Save Workspace (As): the naming dialog, mounted only while open — it
  // subscribes to the whole workspace, and a closed dialog must not re-render
  // on every edit. Mounting per open also starts every open with an empty name.
  const { ndexBaseUrl } = useContext(AppConfigContext)
  const getToken = useCredentialStore((state) => state.getToken)
  const [openWorkspaceNaming, setOpenWorkspaceNaming] = useState(false)
  const handleOpenWorkspaceNaming = (): void => {
    handleClose()
    setOpenWorkspaceNaming(true)
  }

  // Save Network to NDEx: the flow (and its dialogs) outlives the menu.
  const saveFlow = useSaveNetworkToNDExFlow()
  const handleSaveToNDEx = (): void => {
    handleClose()
    saveFlow.start()
  }

  // Save Copy to NDEx: the flow (and its HCX warning) outlives the menu.
  const saveCopyFlow = useSaveNetworkCopyToNDExFlow()
  const handleSaveCopyToNDEx = (): void => {
    handleClose()
    saveCopyFlow.start()
  }

  // Delete network handlers
  const handleOpenDeleteNetworkDialog = (): void => {
    handleClose()
    setOpenDeleteNetworkDialog(true)
  }
  const handleCloseDeleteNetworkDialog = (): void => {
    setOpenDeleteNetworkDialog(false)
  }

  const { deleteCurrentNetwork, deleteAllNetworks } = useDeleteCyNetwork()

  const handleDeleteNetwork = (): void => {
    handleCloseDeleteNetworkDialog()
    deleteCurrentNetwork()
    removeCurrentNetworkStyles.apply()
  }

  // Delete all networks handlers
  const handleOpenDeleteAllNetworksDialog = (): void => {
    handleClose()
    setOpenDeleteAllNetworksDialog(true)
  }
  const handleCloseDeleteAllNetworksDialog = (): void => {
    setOpenDeleteAllNetworksDialog(false)
  }

  const handleDeleteAllNetworks = (): void => {
    handleCloseDeleteAllNetworksDialog()
    deleteAllNetworks()
    removeAllNetworkStyles.apply()
  }

  // Clear Workspace: networks, styles and filters at once
  const clearWorkspace = useClearWorkspace()
  const handleOpenClearWorkspaceDialog = (): void => {
    handleClose()
    setOpenClearWorkspaceDialog(true)
  }

  const builtInItems: MenuItem[] = [
    {
      template: <LoadFromNdexMenuItem onClick={handleOpenNdexDialog} />,
    },
    {
      template: <LoadWorkspaceMenuItem onClick={handleOpenWorkspaceDialog} />,
    },
    {
      template: <LoadDemoNetworksMenuItem onClick={handleClose} />,
    },
    {
      template: (
        <OpenNetworkInCytoscapeMenuItem
          onClick={handleOpenNetworkInCytoscape}
        />
      ),
    },
    {
      label: 'Import',
      icon: <UploadIcon sx={{ mr: 1 }} />,
      items: [
        {
          template: <UploadNetworkMenuItem onClick={handleOpenFileUpload} />,
        },
        {
          template: <JoinTableToNetworkMenuItem onClick={handleClose} />,
        },
      ],
    },
    {
      separator: true,
    },
    {
      label: 'New Network',
      dataTestId: 'new-network-submenu',
      icon: <AddBoxOutlinedIcon sx={{ mr: 1 }} />,
      items: [
        {
          template: (
            <NewNetworkFromSelectionMenuItem
              mode={SubnetworkEdgeMode.AllEdges}
              onClick={handleClose}
            />
          ),
        },
        {
          template: (
            <NewNetworkFromSelectionMenuItem
              mode={SubnetworkEdgeMode.SelectedEdges}
              onClick={handleClose}
            />
          ),
        },
        {
          separator: true,
        },
        {
          template: <DuplicateNetworkMenuItem onClick={handleClose} />,
        },
        {
          template: <NewEmptyNetworkMenuItem onClick={handleClose} />,
        },
      ],
    },
    {
      separator: true,
    },
    {
      template: <SaveToNDExMenuItem onClick={handleSaveToNDEx} />,
    },
    {
      template: <CopyNetworkToNDExMenuItem onClick={handleSaveCopyToNDEx} />,
    },
    {
      template: <DownloadNetworkMenuItem onClick={handleClose} />,
    },
    {
      template: (
        <SaveWorkspaceToNDExOverwriteMenuItem
          onClick={handleClose}
          onSaveAs={handleOpenWorkspaceNaming}
        />
      ),
    },
    {
      template: (
        <SaveWorkspaceToNDExMenuItem onClick={handleOpenWorkspaceNaming} />
      ),
    },
    {
      label: 'Export',
      icon: <DownloadIcon sx={{ mr: 1 }} />,
      items: [
        {
          template: <ExportImageMenuItem onClick={handleOpenExportImage} />,
        },
        {
          template: (
            <ExportTableToFileMenuItem onClick={handleOpenExportTable} />
          ),
        },
      ],
    },
    {
      separator: true,
    },
    {
      template: (
        <RemoveNetworkMenuItem onClick={handleOpenDeleteNetworkDialog} />
      ),
    },
    {
      template: (
        <RemoveAllNetworksMenuItem
          onClick={handleOpenDeleteAllNetworksDialog}
        />
      ),
    },
    {
      separator: true,
    },
    {
      template: (
        <ClearWorkspaceMenuItem onClick={handleOpenClearWorkspaceDialog} />
      ),
    },
  ]
  const menuItems = appendServiceMenuItems(builtInItems, serviceMenuItems)

  return (
    <>
      <DropdownMenu
        id="data-menu"
        label="Data"
        menuItems={menuItems}
        open={open}
        onOpenChange={setOpen}
      />
      <LoadFromNdexDialog
        open={openNdexDialog}
        handleClose={handleCloseNdexDialog}
        initialQuery={ndexInitialQuery ?? undefined}
      />
      <LoadWorkspaceDialog
        open={openWorkspaceDialog}
        handleClose={handleCloseWorkspaceDialog}
      />
      {hasOpenedFileUpload && (
        <LazyDialogBoundary
          name="Import Network from File"
          open={openFileUpload}
        >
          <Suspense fallback={null}>
            <FileUpload
              show={openFileUpload}
              handleClose={handleCloseFileUpload}
            />
          </Suspense>
        </LazyDialogBoundary>
      )}
      {openWorkspaceNaming && (
        <WorkspaceNamingDialog
          openDialog={true}
          onClose={() => setOpenWorkspaceNaming(false)}
          ndexBaseUrl={ndexBaseUrl}
          getToken={getToken}
        />
      )}
      <CytoscapeDesktopPermissionDialog
        open={desktopNotice.open}
        onConfirm={desktopNotice.onConfirm}
        onCancel={desktopNotice.onCancel}
      />
      {hasOpenedExportImage && (
        <LazyDialogBoundary
          name="Export Network to Image"
          open={openExportImage}
        >
          <Suspense fallback={null}>
            <ExportImage
              open={openExportImage}
              handleClose={() => setOpenExportImage(false)}
            />
          </Suspense>
        </LazyDialogBoundary>
      )}
      {openExportTable && (
        <LazyDialogBoundary name="Export Table to File">
          <Suspense fallback={null}>
            <ExportTable handleClose={() => setOpenExportTable(false)} />
          </Suspense>
        </LazyDialogBoundary>
      )}
      <ConfirmationDialog
        title="Remove Current Network"
        message="Do you really want to delete this network?"
        onConfirm={handleDeleteNetwork}
        open={openDeleteNetworkDialog}
        setOpen={setOpenDeleteNetworkDialog}
        buttonTitle="Yes (cannot be undone)"
        isAlert
      >
        {removeCurrentNetworkStyles.control}
      </ConfirmationDialog>
      <ConfirmationDialog
        title="Remove All Networks"
        message="Do you really want to delete all networks from this workspace?"
        onConfirm={handleDeleteAllNetworks}
        open={openDeleteAllNetworksDialog}
        setOpen={setOpenDeleteAllNetworksDialog}
        buttonTitle="Yes (cannot be undone)"
        isAlert
      >
        {removeAllNetworkStyles.control}
      </ConfirmationDialog>
      <ConfirmationDialog
        title="Clear Workspace?"
        message="This will permanently delete all networks, styles and filters in this workspace. Your favorite styles, installed apps and settings are kept. This action cannot be undone."
        onConfirm={clearWorkspace}
        open={openClearWorkspaceDialog}
        setOpen={setOpenClearWorkspaceDialog}
        buttonTitle="Clear Workspace"
        isAlert
      />
      {saveFlow.dialogs}
      {saveCopyFlow.dialogs}
      {dialogs}
    </>
  )
}
