import { v4 as uuidv4 } from 'uuid'

import { IdType } from '../../IdType'
import { Workspace } from '../Workspace'

// const DEF_WORKSPACE_ID = 'newWorkspace'
export const DEF_WORKSPACE_NAME = 'Untitled Workspace'

export const createWorkspace = (): Workspace => {
  const now = new Date()
  return {
    id: uuidv4(),
    name: DEF_WORKSPACE_NAME,
    networkIds: [],
    networkModified: {},
    creationTime: now,
    localModificationTime: now,
    currentNetworkId: '',
    isRemote: false,
  }
}

/**
 * Set the workspace id
 */
export const setId = (workspace: Workspace, id: IdType): Workspace => {
  return {
    ...workspace,
    id,
  }
}

/**
 * Set the workspace name
 */
export const setName = (workspace: Workspace, name: string): Workspace => {
  return {
    ...workspace,
    name,
  }
}

/**
 * Set the isRemote flag
 */
export const setIsRemote = (
  workspace: Workspace,
  isRemote: boolean,
): Workspace => {
  return {
    ...workspace,
    isRemote,
  }
}

/**
 * Set the current network id
 */
export const setCurrentNetworkId = (
  workspace: Workspace,
  currentNetworkId: IdType,
): Workspace => {
  return {
    ...workspace,
    currentNetworkId,
  }
}

/**
 * Add network ids to the workspace, preventing duplicates
 */
export const addNetworkIds = (
  workspace: Workspace,
  ids: IdType | IdType[],
): Workspace => {
  const idsList = Array.isArray(ids) ? ids : [ids]
  const uniqueIds = Array.from(new Set([...idsList, ...workspace.networkIds]))

  return {
    ...workspace,
    networkIds: uniqueIds,
  }
}

/**
 * Delete the current network from the workspace
 */
export const deleteCurrentNetwork = (workspace: Workspace): Workspace => {
  const idsWithoutCurrentNetworkId = workspace.networkIds.filter(
    (id) => id !== workspace.currentNetworkId,
  )

  const updatedWorkspace: Workspace = {
    ...workspace,
    networkIds: idsWithoutCurrentNetworkId,
  }

  // Clear currentNetworkId if no networks remain
  if (idsWithoutCurrentNetworkId.length === 0) {
    updatedWorkspace.currentNetworkId = ''
  }

  return updatedWorkspace
}

/**
 * Delete all networks from the workspace
 */
export const deleteAllNetworks = (workspace: Workspace): Workspace => {
  return {
    ...workspace,
    networkIds: [],
    networkModified: {},
    currentNetworkId: '',
  }
}

/**
 * Delete network(s) from the workspace by id
 */
export const deleteNetwork = (
  workspace: Workspace,
  id: IdType | IdType[],
): Workspace => {
  let newNetworkIds: IdType[] = []
  if (Array.isArray(id)) {
    const toBeDeleted = new Set(id)
    newNetworkIds = workspace.networkIds.filter(
      (netId: IdType) => !toBeDeleted.has(netId),
    )
  } else {
    newNetworkIds = workspace.networkIds.filter((netId) => netId !== id)
  }

  const updatedWorkspace: Workspace = {
    ...workspace,
    networkIds: newNetworkIds,
  }

  // Clear currentNetworkId if no networks remain
  if (newNetworkIds.length === 0) {
    updatedWorkspace.currentNetworkId = ''
  }

  return updatedWorkspace
}

/**
 * Set the modified status for a network
 */
export const setNetworkModified = (
  workspace: Workspace,
  networkId: IdType,
  isModified: boolean,
): Workspace => {
  return {
    ...workspace,
    networkModified: {
      ...workspace.networkModified,
      [networkId]: isModified,
    },
  }
}

/**
 * Delete the modified status for a network
 */
export const deleteNetworkModifiedStatus = (
  workspace: Workspace,
  networkId: IdType,
): Workspace => {
  const rest = { ...workspace.networkModified }
  delete rest[networkId]
  return {
    ...workspace,
    networkModified: rest,
  }
}

/**
 * Delete all network modified statuses
 */
export const deleteAllNetworkModifiedStatuses = (
  workspace: Workspace,
): Workspace => {
  return {
    ...workspace,
    networkModified: {},
  }
}

/**
 * Apply to `target` what changed between `previous` and `next`, and nothing
 * else: `target` is the stored copy of the same workspace, which another tab
 * can have changed, or given another id. A modified flag of a network that is
 * not in the result is left out.
 */
export const applyWorkspaceChanges = (
  target: Workspace,
  previous: Workspace,
  next: Workspace,
): Workspace => {
  const before = new Set(previous.networkIds)
  const after = new Set(next.networkIds)
  const isSameList =
    target.networkIds.length === previous.networkIds.length &&
    target.networkIds.every((id, i) => id === previous.networkIds[i])
  const networkIds = isSameList
    ? [...next.networkIds] // Its order counts too
    : Array.from(
        new Set([
          ...next.networkIds.filter((id) => !before.has(id)),
          ...target.networkIds.filter((id) => !before.has(id) || after.has(id)),
        ]),
      )

  const modified = new Map(Object.entries(target.networkModified ?? {}))
  const oldFlags = new Map(Object.entries(previous.networkModified ?? {}))
  const newFlags = new Map(Object.entries(next.networkModified ?? {}))
  for (const id of new Set([...oldFlags.keys(), ...newFlags.keys()])) {
    if (oldFlags.get(id) === newFlags.get(id)) continue
    if (newFlags.has(id)) {
      modified.set(id, newFlags.get(id))
    } else {
      modified.delete(id)
    }
  }
  const present = new Set(networkIds)

  return {
    ...target,
    name: next.name !== previous.name ? next.name : target.name,
    isRemote:
      next.isRemote !== previous.isRemote ? next.isRemote : target.isRemote,
    currentNetworkId:
      next.currentNetworkId !== previous.currentNetworkId
        ? next.currentNetworkId
        : target.currentNetworkId,
    networkIds,
    networkModified: Object.fromEntries(
      [...modified].filter(([id]) => present.has(id)),
    ),
  }
}
