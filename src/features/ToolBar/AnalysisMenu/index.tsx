import { ToolbarMenuItem as MenuItem } from '@/features/ToolBar/menuItemModel'
import { useCallback, useState } from 'react'

import { panelApi } from '@/app-api/core/panelApi'
import { RootMenu } from '@/models/AppModel/RootMenu'
import { useExploreSettingsStore } from '@/data/hooks/stores/ExploreSettingsStore'
import { useWorkspaceStore } from '@/data/hooks/stores/WorkspaceStore'
import { Panel } from '@/models/UiModel/Panel'
import { RightPanelTabId } from '@/models/UiModel/PanelTab'
// Direct file imports: the components barrel would pull LLMQueryResultPanel
// (and its query stack) into this eager menu chunk.
import { LLMQueryOptionsDialog } from '@/features/LLMQuery/components/LLMQueryOptionsDialog'
import { LLMQueryOptionsMenuItem } from '@/features/LLMQuery/components/LLMQueryOptionsMenuItem'
import { RunLLMQueryMenuItem } from '@/features/LLMQuery/components/RunLLMQueryMenuItem'
import { appendServiceMenuItems } from '../AppMenu/appendServiceMenuItems'
import { useServiceAppMenu } from '../AppMenu/useServiceAppMenu'
import { DropdownMenu, DropdownMenuItem } from '../DropdownMenu'
import { useMenuBarMenu } from '../MenuBar'

export const AnalysisMenu = () => {
  const { open, setOpen } = useMenuBarMenu('analysis-menu')
  const [openDialog, setOpenDialog] = useState(false)

  const hasNoNetworks =
    useWorkspaceStore((state) => state.workspace.networkIds).length === 0

  const handleClose = (): void => {
    setOpen(false)
  }

  const closeMenu = useCallback((): void => {
    setOpen(false)
  }, [setOpen])

  // Service apps whose cyWebMenuItem.root resolves to the Analysis menu.
  const { menuItems: serviceMenuItems, dialogs } = useServiceAppMenu(
    RootMenu.Analysis,
    closeMenu,
  )

  const handleOpenDialog = (): void => {
    handleClose()
    setOpenDialog(true)
  }

  const handleCloseDialog = (): void => {
    setOpenDialog(false)
  }

  const exploreEnabled = useExploreSettingsStore((state) => state.enabled)
  const setExploreEnabled = useExploreSettingsStore((state) => state.setEnabled)

  // Turning the experimental Explore tab on also shows it, so the click has a
  // visible result; turning it off just removes the tab.
  const toggleExplore = (): void => {
    handleClose()
    const enable = !exploreEnabled
    setExploreEnabled(enable)
    if (enable) {
      panelApi.open(Panel.RIGHT, RightPanelTabId.EXPLORE)
    }
  }

  const builtInItems: MenuItem[] = [
    {
      template: <RunLLMQueryMenuItem onClick={handleClose} />,
    },
    {
      separator: true,
    },
    {
      template: <LLMQueryOptionsMenuItem onClick={handleOpenDialog} />,
    },
    {
      separator: true,
    },
    {
      // A show/hide toggle, like Layout > Layout Tools: the checkmark shows
      // whether the tab is on.
      checked: exploreEnabled,
      template: (
        <DropdownMenuItem
          dataTestId="analysis-menu-explore"
          label="Explore (experimental)"
          checked={exploreEnabled}
          tooltip={
            exploreEnabled
              ? 'Remove the Explore tab from the right panel'
              : 'Add the Explore tab to the right panel: charts and tools generated from your tables'
          }
          onClick={toggleExplore}
        />
      ),
    },
  ]
  const menuItems = appendServiceMenuItems(builtInItems, serviceMenuItems)

  return (
    <>
      <DropdownMenu
        id="analysis-menu"
        label="Analysis"
        menuItems={menuItems}
        open={open}
        disabled={hasNoNetworks}
        disabledTooltip="Load or create a network first"
        onOpenChange={setOpen}
      />
      <LLMQueryOptionsDialog
        open={openDialog}
        handleClose={handleCloseDialog}
      />
      {dialogs}
    </>
  )
}
