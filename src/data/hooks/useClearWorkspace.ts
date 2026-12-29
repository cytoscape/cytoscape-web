import { useCallback } from 'react'

import { clearWorkspace } from './clearWorkspace'
import { useUrlNavigation } from './navigation/useUrlNavigation'
import { useWorkspaceStore } from './stores/WorkspaceStore'

/**
 * Hook that returns a function to clear the workspace (`clearWorkspace`) and
 * move the URL off the deleted network, for the reasons given in
 * `useDeleteCyNetwork`'s `deleteAllNetworks`.
 */
export const useClearWorkspace = (): (() => void) => {
  const { navigateToNetwork } = useUrlNavigation()

  return useCallback((): void => {
    clearWorkspace()
    navigateToNetwork({
      workspaceId: useWorkspaceStore.getState().workspace.id,
      networkId: '',
      searchParams: new URLSearchParams(location.search),
      replace: true,
      force: true,
    })
  }, [navigateToNetwork])
}
