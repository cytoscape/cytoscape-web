import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Network } from '../../../models/NetworkModel'
import { Table } from '../../../models/TableModel'
import { createWorkspace } from '../../../models/WorkspaceModel/impl/workspaceImpl'
import {
  clearNetworksFromDb,
  closeDb,
  deleteDb,
  getDb,
  getNetworkFromDb,
  getNetworkSummaryFromDb,
  getSharedStyleFromDb,
  getStyleBindingFromDb,
  putSharedStyleToDb,
  putStyleBindingToDb,
  getUndoRedoStackFromDb,
  getWorkspaceFromDb,
  DB_NAME,
  initializeDb,
  keepAppTablesThisSession,
  ObjectStoreNames,
  putNetworkSummaryToDb,
  putNetworkToDb,
  putTablesToDb,
  putUndoRedoStackToDb,
  putWorkspaceToDb,
} from '../index'
/**
 * Tests for database snapshot import/export functionality
 */
import {
  deleteProfileDb,
  getProfileSetting,
  putInstalledApps,
  putProfileSetting,
  putProfileStyle,
  readInstalledApps,
  readProfileStyle,
  readProfileStyles,
} from '../profileDb'
import { withStyleWriteLock } from '../styleWriteLock'
import { parseManifestSource } from '../../../models/AppModel/impl/installedAppRecord'
import {
  InstalledClientApp,
  InstalledServiceApp,
} from '../../../models/AppModel/InstalledApp'
import {
  FALLBACK_STYLE_ID,
  SharedStyle,
  VisualPropertyName,
} from '../../../models/VisualStyleModel'
import { getBuiltinStyle } from '../../../models/VisualStyleModel/impl/sharedStyleImpl'
import { createVisualStyle } from '../../../models/VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '../../../models/VisualStyleModel/impl/visualStyleImpl'
import { serializeVisualStyle } from '../serialization/mapSerialization'
import { sharedStyleToRow } from '../serialization/sharedStyleRows'
import { announceProfileStyleChange } from '../profileStyleChannel'
import {
  exportDatabaseSnapshot,
  importDatabaseSnapshot,
  importDatabaseSnapshotFromFile,
  SnapshotProfileSetting,
  withLegacyStylesMigrated,
} from './index'
import {
  MAX_SNAPSHOT_SIZE_BYTES,
  sanitizeRecord,
  validateSnapshotFile,
  validateSnapshotStructure,
} from './snapshotValidator'

vi.mock(import('../profileStyleChannel'), async (importOriginal) => ({
  ...(await importOriginal()),
  announceProfileStyleChange: vi.fn(),
}))
// Pass-through, so a test can make one profile read fail
vi.mock(import('../profileDb'), async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, readProfileStyles: vi.fn(actual.readProfileStyles) }
})

describe('Database Snapshot Import/Export', () => {
  beforeEach(async () => {
    await deleteDb()
    await initializeDb()
  })

  afterEach(async () => {
    await closeDb()
  })

  describe('exportDatabaseSnapshot', () => {
    it('should export an empty database', async () => {
      const snapshotJson = await exportDatabaseSnapshot()
      const snapshot = JSON.parse(snapshotJson)

      expect(snapshot.metadata).toBeDefined()
      expect(snapshot.metadata.version).toBeGreaterThan(0)
      expect(snapshot.metadata.exportDate).toBeDefined()
      expect(snapshot.metadata.exportVersion).toBeDefined()
      // buildId and buildDate are optional (only present if env vars are set)
      expect(snapshot.data).toBeDefined()
    })

    it('should export database with data', async () => {
      // Add test data
      const testNetwork: Network = {
        id: 'test-network-1',
        nodes: [{ id: 'node1' }, { id: 'node2' }],
        edges: [{ id: 'edge1', s: 'node1', t: 'node2' }],
      }

      const testNodeTable: Table = {
        id: 'test-network-1-nodes',
        columns: [],
        rows: new Map(),
      }

      const testEdgeTable: Table = {
        id: 'test-network-1-edges',
        columns: [],
        rows: new Map(),
      }

      await putNetworkToDb(testNetwork)
      await putTablesToDb('test-network-1', testNodeTable, testEdgeTable)

      const snapshotJson = await exportDatabaseSnapshot()
      const snapshot = JSON.parse(snapshotJson)

      expect(snapshot.data[ObjectStoreNames.CyNetworks]).toBeDefined()
      expect(
        snapshot.data[ObjectStoreNames.CyNetworks]?.length,
      ).toBeGreaterThan(0)
      expect(snapshot.data[ObjectStoreNames.CyTables]).toBeDefined()
    })

    it('should include all object stores in export', async () => {
      const snapshotJson = await exportDatabaseSnapshot()
      const snapshot = JSON.parse(snapshotJson)

      const expectedStores = Object.values(ObjectStoreNames)
      for (const storeName of expectedStores) {
        expect(snapshot.data).toHaveProperty(storeName)
        expect(Array.isArray(snapshot.data[storeName])).toBe(true)
      }
    })
  })

  // A session held at v14 has no shared-style tables, so a snapshot's styles
  // have nowhere to go; a replace import would also clear the current data.
  it('refuses an import in a session held at v14 and keeps the current data', async () => {
    await putSharedStyleToDb({
      id: 'style-in',
      name: 'Incoming',
      kind: 'workspace',
      createdAt: 1,
      visualStyle: createVisualStyle(),
    })
    const snapshotJson = await exportDatabaseSnapshot()
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      await putWorkspaceToDb({ ...createWorkspace(), id: 'ws-current' })

      await expect(
        importDatabaseSnapshot(snapshotJson, { clearExisting: true }),
      ).rejects.toThrow(/reload/i)

      const db = await getDb()
      expect(await db.workspace.get('ws-current')).toBeDefined()
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  })

  // A session held at v14 keeps its styles in the legacy rows. A snapshot
  // without them resets every network to Minimal on import.
  it('exports the legacy style rows in a session held at v14', async () => {
    await deleteDb()
    await closeDb()
    await Dexie.delete(DB_NAME)
    await keepAppTablesThisSession(true)
    try {
      await initializeDb()
      const db = await getDb()
      await db.table('cyVisualStyles').put({
        id: 'net-a',
        visualStyle: serializeVisualStyle(createVisualStyle()),
      })
      await db.table('cyStyleLibrary').put({ id: 'template-1', name: 'T' })

      const snapshot = JSON.parse(await exportDatabaseSnapshot())

      expect(snapshot.data.cyVisualStyles.map((row: any) => row.id)).toEqual([
        'net-a',
      ])
      expect(snapshot.data.cyStyleLibrary.map((row: any) => row.id)).toEqual([
        'template-1',
      ])
    } finally {
      await closeDb()
      await keepAppTablesThisSession(false)
    }
  })

  describe('importDatabaseSnapshot', () => {
    it('should import a valid snapshot', async () => {
      // Create a test snapshot
      const testNetwork: Network = {
        id: 'import-test-1',
        nodes: [{ id: 'n1' }, { id: 'n2' }],
        edges: [{ id: 'e1', s: 'n1', t: 'n2' }],
      }

      await putNetworkToDb(testNetwork)

      const snapshotJson = await exportDatabaseSnapshot()
      await clearNetworksFromDb()

      const result = await importDatabaseSnapshot(snapshotJson)

      expect(result.success).toBe(true)
      expect(
        result.importedCounts[ObjectStoreNames.CyNetworks],
      ).toBeGreaterThan(0)

      const imported = await getNetworkFromDb('import-test-1')
      expect(imported).toBeDefined()
      expect(imported?.id).toBe('import-test-1')
    })

    it('should reject invalid JSON', async () => {
      await expect(importDatabaseSnapshot('invalid json {')).rejects.toThrow(
        'Invalid JSON format',
      )
    })

    it('should reject snapshot without metadata', async () => {
      const invalidSnapshot = JSON.stringify({ data: {} })

      await expect(importDatabaseSnapshot(invalidSnapshot)).rejects.toThrow(
        'Snapshot validation failed',
      )
    })

    it('should reject snapshot without data', async () => {
      const invalidSnapshot = JSON.stringify({
        metadata: {
          version: 7,
          exportDate: new Date().toISOString(),
          exportVersion: '1.0.0',
        },
      })

      await expect(importDatabaseSnapshot(invalidSnapshot)).rejects.toThrow(
        'Snapshot validation failed',
      )
    })

    it('should accept snapshot with any version value', async () => {
      // Version validation has been removed, so any version should be accepted
      const snapshotWithStringVersion = JSON.stringify({
        metadata: {
          version: '7',
          exportDate: new Date().toISOString(),
          exportVersion: '1.0.0',
        },
        data: {},
      })

      // Should not throw - version is not validated
      await expect(
        importDatabaseSnapshot(snapshotWithStringVersion),
      ).resolves.toBeDefined()
    })

    it('should reject snapshot exceeding size limit', async () => {
      const largeString = 'x'.repeat(MAX_SNAPSHOT_SIZE_BYTES + 1)
      const invalidSnapshot = JSON.stringify({
        metadata: {
          version: 7,
          exportDate: new Date().toISOString(),
          exportVersion: '1.0.0',
        },
        data: { largeData: largeString },
      })

      await expect(importDatabaseSnapshot(invalidSnapshot)).rejects.toThrow(
        'exceeds maximum allowed size',
      )
      // Building and stringifying a >MAX_SNAPSHOT_SIZE_BYTES string genuinely
      // takes over a second — this test is slow, not stuck, so it opts out of
      // the 1s default rather than flaking under parallel workers.
    }, 15_000)

    it('should handle merge mode', async () => {
      // Create initial data
      const network1: Network = {
        id: 'merge-test-1',
        nodes: [{ id: 'n1' }],
        edges: [],
      }
      await putNetworkToDb(network1)

      // Create snapshot with additional data
      const network2: Network = {
        id: 'merge-test-2',
        nodes: [{ id: 'n2' }],
        edges: [],
      }
      const snapshotJson = await exportDatabaseSnapshot()
      await putNetworkToDb(network2)

      // Import with merge
      const result = await importDatabaseSnapshot(snapshotJson, { merge: true })

      expect(result.success).toBe(true)
      // Both networks should exist
      const net1 = await getNetworkFromDb('merge-test-1')
      const net2 = await getNetworkFromDb('merge-test-2')
      expect(net1).toBeDefined()
      expect(net2).toBeDefined()
    })

    it('should handle skipConflicts mode', async () => {
      // Create initial data
      const network1: Network = {
        id: 'skip-test-1',
        nodes: [{ id: 'n1' }],
        edges: [],
      }
      await putNetworkToDb(network1)

      // Create snapshot with same ID
      const snapshotJson = await exportDatabaseSnapshot()

      // Import with skipConflicts
      const result = await importDatabaseSnapshot(snapshotJson, {
        merge: true,
        skipConflicts: true,
      })

      expect(result.success).toBe(true)
      if (result.skippedCounts) {
        expect(
          result.skippedCounts[ObjectStoreNames.CyNetworks] || 0,
        ).toBeGreaterThan(0)
      }
    })
  })

  // #1060: a snapshot made before DB v17 carries per-network style rows
  describe('legacy style rows (review on #1063)', () => {
    const legacyStyle = (color: string) =>
      serializeVisualStyle({
        ...createVisualStyle(),
        nodeBackgroundColor: {
          ...createVisualStyle().nodeBackgroundColor,
          defaultValue: color,
        },
      })

    /** This database's own export, with the given legacy tables added. */
    const snapshotWith = async (
      legacy: Record<string, unknown>,
    ): Promise<string> => {
      const snapshot = JSON.parse(await exportDatabaseSnapshot())
      snapshot.data = { ...snapshot.data, ...legacy }
      return JSON.stringify(snapshot)
    }

    it.each(['cyVisualStyles', 'cyStyleLibrary'])(
      'rejects %s that is not an array before clearing anything',
      async (table) => {
        await putNetworkToDb({ id: 'keep-me', nodes: [], edges: [] })
        const snapshotJson = await snapshotWith({ [table]: { not: 'array' } })

        await expect(
          importDatabaseSnapshot(snapshotJson, { clearExisting: true }),
        ).rejects.toThrow(`${table} must be an array`)
        expect(await getNetworkFromDb('keep-me')).toBeDefined()
      },
    )

    // A v10 row: its style keeps its own id when that id is free
    const v10Row = (networkId: string, styleId: string, color: string) => ({
      id: networkId,
      activeStyleId: styleId,
      styles: {
        [styleId]: {
          id: styleId,
          name: 'Incoming',
          visualStyle: legacyStyle(color),
        },
      },
    })

    it('keeps the destination style and binds the incoming network to its own', async () => {
      const styleId = 'shared-style-id'
      await putSharedStyleToDb({
        id: styleId,
        name: 'Destination',
        kind: 'workspace',
        createdAt: 1,
        visualStyle: VisualStyleImpl.setDefault(
          createVisualStyle(),
          VisualPropertyName.NodeBackgroundColor,
          '#000001',
        ),
      })
      const snapshot = JSON.parse(await exportDatabaseSnapshot())
      snapshot.data = {
        ...snapshot.data,
        workspace: [
          { ...createWorkspace(), id: 'ws-in', networkIds: ['net-in'] },
        ],
        cyVisualStyles: [v10Row('net-in', styleId, '#ABCDEF')],
        cyStyles: [],
        cyStyleBindings: [],
      }

      const result = await importDatabaseSnapshot(JSON.stringify(snapshot), {
        merge: true,
        skipConflicts: true,
      })

      expect(result.success).toBe(true)
      const destination = await getSharedStyleFromDb(styleId)
      expect(destination?.name).toBe('Destination')
      expect(destination?.visualStyle.nodeBackgroundColor.defaultValue).toBe(
        '#000001',
      )
      const binding = await getStyleBindingFromDb('net-in')
      expect(binding?.styleId).toBeDefined()
      expect(binding?.styleId).not.toBe(styleId)
      const incoming = await getSharedStyleFromDb(binding!.styleId)
      expect(incoming?.visualStyle.nodeBackgroundColor.defaultValue).toBe(
        '#ABCDEF',
      )
    })

    // #1060 phase 5: a snapshot's history holding a pre-v17 style switch
    // (SWITCH_STYLE) is cleared, with or without legacy style rows; the rest
    // is kept
    it('clears snapshot undo history holding a pre-v17 style switch', () => {
      const stack = (undoCommand: string) => ({
        undoStack: [
          {
            undoCommand,
            description: 'edit',
            undoParams: ['net', 'a'],
            redoParams: ['net', 'b'],
          },
        ],
        redoStack: [],
      })
      const undoStacks = [
        { id: 'switched', undoRedoStack: stack('SWITCH_STYLE') },
        { id: 'plain', undoRedoStack: stack('SET_DEFAULT_VP_VALUE') },
      ]
      for (const data of [
        {
          workspace: [{ id: 'ws', networkIds: ['net-a'] }],
          cyVisualStyles: [v10Row('net-a', 'fixed-style-id', '#123123')],
          undoStacks,
        },
        { undoStacks },
      ]) {
        const migrated = withLegacyStylesMigrated(data)
        const byId = Object.fromEntries(
          migrated.undoStacks.map((row: any) => [row.id, row.undoRedoStack]),
        )
        expect(byId.switched).toEqual({ undoStack: [], redoStack: [] })
        expect(byId.plain.undoStack).toHaveLength(1)
      }
    })

    it('stops when it cannot check the destination style ids', async () => {
      await putNetworkToDb({ id: 'keep-me', nodes: [], edges: [] })
      const snapshotJson = await snapshotWith({
        cyVisualStyles: [v10Row('net-in', 'some-id', '#ABCDEF')],
      })
      const db = await getDb()
      const read = vi
        .spyOn(db.cyStyles, 'toCollection')
        .mockImplementation(() => {
          throw new Error('read failed')
        })
      try {
        await expect(
          importDatabaseSnapshot(snapshotJson, { merge: true }),
        ).rejects.toThrow('Could not check the snapshot styles')
      } finally {
        read.mockRestore()
      }
      expect(await getStyleBindingFromDb('net-in')).toBeUndefined()
    })

    it('gives a migrated style a free id when the destination has its id', () => {
      // A v10 row, so the style keeps the same id on every conversion
      const data = {
        workspace: [{ id: 'ws', networkIds: ['net-a'] }],
        cyVisualStyles: [v10Row('net-a', 'fixed-style-id', '#123123')],
      }
      const free = withLegacyStylesMigrated(data)
      const styleId: string = free.cyStyles[0].id
      expect(styleId).toBe('fixed-style-id')
      expect(free.cyStyleBindings[0].styleId).toBe(styleId)

      const taken = withLegacyStylesMigrated(data, new Set([styleId]))
      expect(taken.cyStyles[0].id).not.toBe(styleId)
      // The binding follows the style to its new id
      expect(taken.cyStyleBindings[0].styleId).toBe(taken.cyStyles[0].id)
      expect(taken.cyStyles[0].visualStyle).toEqual(
        free.cyStyles[0].visualStyle,
      )
    })
  })

  describe('validateSnapshotStructure', () => {
    it('should validate a correct snapshot structure', () => {
      const snapshot = {
        metadata: {
          version: 7,
          exportDate: new Date().toISOString(),
          exportVersion: '1.0.0',
        },
        data: {
          [ObjectStoreNames.CyNetworks]: [],
          [ObjectStoreNames.CyTables]: [],
        },
      }

      const result = validateSnapshotStructure(snapshot)
      expect(result.isValid).toBe(true)
      expect(result.errors.length).toBe(0)
    })

    it('should reject snapshot with missing metadata', () => {
      const snapshot = { data: {} }
      const result = validateSnapshotStructure(snapshot)
      expect(result.isValid).toBe(false)
      expect(result.errors.length).toBeGreaterThan(0)
    })

    it('should accept snapshot with any version value', () => {
      // Version validation has been removed
      const snapshot = {
        metadata: {
          version: 'invalid',
          exportDate: new Date().toISOString(),
          exportVersion: '1.0.0',
        },
        data: {},
      }
      const result = validateSnapshotStructure(snapshot)
      // Version is not validated, so errors should not mention version
      const versionErrors = result.errors.filter((e) =>
        e.toLowerCase().includes('version'),
      )
      expect(versionErrors.length).toBe(0)
    })

    it('should not warn about version differences', () => {
      // Version validation has been removed, so no warnings about version
      const snapshot = {
        metadata: {
          version: 999,
          exportDate: new Date().toISOString(),
          exportVersion: '1.0.0',
        },
        data: {},
      }
      const result = validateSnapshotStructure(snapshot)
      // Should not have version-related warnings
      expect(result.warnings.some((w) => w.includes('version'))).toBe(false)
    })

    it('should reject non-array data in object stores', () => {
      const snapshot = {
        metadata: {
          version: 7,
          exportDate: new Date().toISOString(),
          exportVersion: '1.0.0',
        },
        data: {
          [ObjectStoreNames.CyNetworks]: 'not-an-array',
        },
      }
      const result = validateSnapshotStructure(snapshot)
      expect(result.isValid).toBe(false)
    })
  })

  describe('validateSnapshotFile', () => {
    it('should validate a valid file', () => {
      const file = new File(['{}'], 'test.json', { type: 'application/json' })
      const result = validateSnapshotFile(file)
      expect(result.isValid).toBe(true)
    })

    // SKIPPED (test-environment limitation): building a File from a
    // ~500MB string (MAX_SNAPSHOT_SIZE_BYTES + 1) makes jsdom's File
    // constructor throw "RangeError: Invalid array length" during USVString
    // conversion — not a real bug in validateSnapshotFile. Re-enable when the
    // size-limit branch can be exercised without allocating the full buffer.
    console.warn(
      '[skipped] snapshot › validateSnapshotFile rejects oversized file — jsdom File cannot allocate a ~500MB string',
    )
    it.skip('should reject file exceeding size limit', () => {
      const largeContent = 'x'.repeat(MAX_SNAPSHOT_SIZE_BYTES + 1)
      const file = new File([largeContent], 'test.json', {
        type: 'application/json',
      })
      const result = validateSnapshotFile(file)
      expect(result.isValid).toBe(false)
    })

    it('should warn about non-json extension', () => {
      const file = new File(['{}'], 'test.txt', { type: 'application/json' })
      const result = validateSnapshotFile(file)
      expect(result.warnings.length).toBeGreaterThan(0)
    })
  })

  describe('importDatabaseSnapshotFromFile', () => {
    it('should clear all workspaces before importing', async () => {
      // Create a workspace in the database
      const db = await getDb()
      const testWorkspace = createWorkspace()
      testWorkspace.id = 'test-workspace-1'
      testWorkspace.name = 'Test Workspace'
      await putWorkspaceToDb(testWorkspace)

      // Verify workspace exists
      const workspaceBefore = await getWorkspaceFromDb('test-workspace-1')
      expect(workspaceBefore).toBeDefined()
      expect(workspaceBefore.id).toBe('test-workspace-1')

      // Create a snapshot file
      const snapshotJson = await exportDatabaseSnapshot()
      const file = new File([snapshotJson], 'test-snapshot.json', {
        type: 'application/json',
      })

      // Import the snapshot
      await importDatabaseSnapshotFromFile(file)

      // Verify workspace was cleared before import, then workspace from snapshot was imported
      const workspaceCount = await db.workspace.count()
      expect(workspaceCount).toBe(1)
      // Verify the workspace from the snapshot was imported
      const importedWorkspace = await getWorkspaceFromDb('test-workspace-1')
      expect(importedWorkspace).toBeDefined()
      expect(importedWorkspace.id).toBe('test-workspace-1')
    })

    it('should import snapshot after clearing workspaces', async () => {
      // Create initial workspace and network
      const testWorkspace = createWorkspace()
      testWorkspace.id = 'initial-workspace'
      await putWorkspaceToDb(testWorkspace)

      const testNetwork: Network = {
        id: 'import-file-test-1',
        nodes: [{ id: 'n1' }, { id: 'n2' }],
        edges: [{ id: 'e1', s: 'n1', t: 'n2' }],
      }
      await putNetworkToDb(testNetwork)

      // Export snapshot
      const snapshotJson = await exportDatabaseSnapshot()
      const file = new File([snapshotJson], 'test-snapshot.json', {
        type: 'application/json',
      })

      // Clear networks to simulate fresh state
      await clearNetworksFromDb()

      // Import from file (should clear workspaces and import data including workspace)
      const result = await importDatabaseSnapshotFromFile(file)

      expect(result.success).toBe(true)
      // Workspace should be imported from snapshot
      const db = await getDb()
      const workspaceCount = await db.workspace.count()
      expect(workspaceCount).toBe(1)
      // Verify the workspace from snapshot was imported
      const importedWorkspace = await getWorkspaceFromDb('initial-workspace')
      expect(importedWorkspace).toBeDefined()
      expect(importedWorkspace.id).toBe('initial-workspace')
      // Network data should also be imported
      const imported = await getNetworkFromDb('import-file-test-1')
      expect(imported).toBeDefined()
    })

    // REVIEW.md R2-3: workspaces used to be cleared BEFORE the file content
    // was read or validated, so a corrupt file destroyed the user's
    // workspace. The clear must only happen after the snapshot has been
    // parsed and validated.
    describe('workspace preservation on failed import (regression: R2-3)', () => {
      it('preserves existing workspaces when the file contains invalid JSON', async () => {
        const testWorkspace = createWorkspace()
        testWorkspace.id = 'precious-workspace'
        await putWorkspaceToDb(testWorkspace)

        const file = new File(['{ this is not valid JSON'], 'corrupt.json', {
          type: 'application/json',
        })

        await expect(importDatabaseSnapshotFromFile(file)).rejects.toThrow()

        const db = await getDb()
        const workspaces = await db.workspace.toArray()
        expect(workspaces.map((w: any) => w.id)).toContain('precious-workspace')
      })

      it('preserves existing workspaces when the snapshot fails structure validation', async () => {
        const testWorkspace = createWorkspace()
        testWorkspace.id = 'precious-workspace-2'
        await putWorkspaceToDb(testWorkspace)

        const notASnapshot = JSON.stringify({ foo: 'bar' })
        const file = new File([notASnapshot], 'not-a-snapshot.json', {
          type: 'application/json',
        })

        await expect(importDatabaseSnapshotFromFile(file)).rejects.toThrow()

        const db = await getDb()
        const workspaces = await db.workspace.toArray()
        expect(workspaces.map((w: any) => w.id)).toContain(
          'precious-workspace-2',
        )
      })
    })
  })

  // REVIEW.md R2-6/7/8/14: snapshot fidelity. Export used raw
  // JSON.stringify (Maps → {}, Dates → strings), exported and re-imported
  // dexie-observable's internal tables, only "replaced" the workspace
  // store, and stamped no usable format version.
  // #1026: installed apps moved out of cyweb-db into the profile database.
  // Snapshots keep them, as the one exception to "profile data is not in
  // snapshots", and import merges them.
  describe('installed apps', () => {
    const client = (
      id: string,
      status: InstalledClientApp['status'] = 'active',
    ): InstalledClientApp => ({
      type: 'client',
      id,
      entry: {
        id,
        url: `https://apps.cytoscape.org/web/${id}/1.0.0/remoteEntry.js`,
        author: 'Test',
      },
      status,
      source: 'appstore',
      installedAt: '2026-12-01T00:00:00.000Z',
    })
    const service = (url: string): InstalledServiceApp => ({
      type: 'service',
      id: url,
      metadata: {
        name: 'Service',
        version: '1.0.0',
        cyWebActions: [],
        cyWebMenuItem: { root: 'Apps', path: [] },
        author: null,
        citation: null,
        parameters: [],
      },
      source: 'appstore',
      installedAt: '2026-12-01T00:00:00.000Z',
    })
    const sorted = async () =>
      (await readInstalledApps()).sort((a, b) =>
        `${a.type}${a.id}`.localeCompare(`${b.type}${b.id}`),
      )
    const metadata = {
      version: 14,
      exportDate: new Date().toISOString(),
      exportVersion: 'test',
    }

    beforeEach(async () => {
      await deleteProfileDb()
    })

    afterEach(async () => {
      await deleteProfileDb()
    })

    it('round-trips installed apps through export → import', async () => {
      const apps = [client('hello'), service('https://service.example.org/v1')]
      await putInstalledApps(apps)

      const snapshotJson = await exportDatabaseSnapshot()
      expect(JSON.parse(snapshotJson).profile.installedApps).toHaveLength(2)
      await deleteProfileDb()

      const result = await importDatabaseSnapshot(snapshotJson, {
        clearExisting: true,
      })

      expect(result.success).toBe(true)
      expect(result.importedInstalledApps).toBe(2)
      expect(await sorted()).toEqual(apps)
    })

    // Review on #1029: a record wraps service metadata in `metadata`, one
    // level deeper than the flat serviceApps row it replaced, so metadata
    // at the depth limit must still round-trip.
    it('round-trips a service app whose metadata is at the depth limit', async () => {
      let extension: unknown = true
      for (let i = 0; i < 9; i++) extension = { next: extension }
      const deep = {
        ...service('https://service.example.org/deep'),
        metadata: {
          ...service('https://service.example.org/deep').metadata,
          extension,
        },
      }
      await putInstalledApps([deep])

      const snapshotJson = await exportDatabaseSnapshot()
      await deleteProfileDb()
      const result = await importDatabaseSnapshot(snapshotJson, {
        clearExisting: true,
      })

      expect(result.success).toBe(true)
      expect(await readInstalledApps()).toEqual([deep])
    })

    it('merges on import: adds and updates, never removes', async () => {
      await putInstalledApps([client('kept'), client('hello', 'active')])
      const snapshotJson = JSON.stringify({
        metadata,
        data: {},
        profile: {
          installedApps: [client('hello', 'inactive'), client('new')],
        },
      })

      await importDatabaseSnapshot(snapshotJson, { clearExisting: true })

      expect(await sorted()).toEqual([
        client('hello', 'inactive'),
        client('kept'),
        client('new'),
      ])
    })

    it('skips invalid installed apps in a snapshot', async () => {
      const snapshotJson = JSON.stringify({
        metadata,
        data: {},
        profile: {
          installedApps: [
            { ...client('bad'), entry: { id: 'bad' } },
            client('good'),
            'not a record',
          ],
        },
      })

      const result = await importDatabaseSnapshot(snapshotJson)

      expect(result.importedInstalledApps).toBe(1)
      expect(await readInstalledApps()).toEqual([client('good')])
    })

    it('converts the app data of a snapshot made before #1026', async () => {
      const { type: _type, id: _id, ...legacyClient } = client('hello')
      const snapshotJson = JSON.stringify({
        metadata,
        data: {
          [ObjectStoreNames.Workspace]: [
            {
              ...createWorkspace(),
              id: 'ws-old',
              installedApps: [legacyClient],
            },
          ],
          serviceApps: [
            {
              url: 'https://service.example.org/v1',
              ...service('https://service.example.org/v1').metadata,
            },
          ],
          appSettings: [
            { key: 'manifestSource', value: { type: 'inline', content: '[]' } },
          ],
        },
      })

      const result = await importDatabaseSnapshot(snapshotJson, {
        clearExisting: true,
      })

      expect(result.success).toBe(true)
      expect(await sorted()).toEqual([
        client('hello'),
        {
          ...service('https://service.example.org/v1'),
          installedAt: expect.any(String),
        },
      ])
      // The dropped stores are skipped (cyweb-db v15 has none), and the
      // workspace field is not written back into the row.
      const db = await getDb()
      expect(db.tables.map((table) => table.name)).not.toContain('serviceApps')
      expect(result.importedCounts).not.toHaveProperty('serviceApps')
      expect(result.importedCounts).not.toHaveProperty('appSettings')
      const row = await db.table(ObjectStoreNames.Workspace).get('ws-old')
      expect(row).toBeDefined()
      expect('installedApps' in row).toBe(false)
    })

    it('ignores the workspace field of a snapshot that has a profile section', async () => {
      const { type: _type, id: _id, ...stale } = client('stale')
      const snapshotJson = JSON.stringify({
        metadata,
        data: {
          [ObjectStoreNames.Workspace]: [
            { ...createWorkspace(), id: 'ws-1', installedApps: [stale] },
          ],
        },
        profile: { installedApps: [client('current')] },
      })

      await importDatabaseSnapshot(snapshotJson)

      expect(await readInstalledApps()).toEqual([client('current')])
    })
  })

  // Review on #1029: profile data, and the legacy stores import converts,
  // must be depth-checked before a replace-import clears anything.
  describe('nesting limits outside the cyweb-db stores', () => {
    const metadata = {
      version: 15,
      exportDate: new Date().toISOString(),
      exportVersion: 'test',
    }
    /** An object nested `depth` levels deep. */
    const nested = (depth: number): Record<string, unknown> => {
      let value: Record<string, unknown> = { leaf: true }
      for (let i = 0; i < depth; i++) value = { next: value }
      return value
    }

    beforeEach(async () => {
      await deleteProfileDb()
      await putWorkspaceToDb({ ...createWorkspace(), id: 'kept-ws' })
    })

    afterEach(async () => {
      await deleteProfileDb()
    })

    it.each([
      [
        'an installed app',
        { profile: { installedApps: [{ type: 'client', deep: nested(50) }] } },
      ],
      ['a setting', { profile: { settings: { manifestSource: nested(50) } } }],
      [
        'a service app of an older snapshot',
        { serviceApps: [{ url: 'https://s.example.org', deep: nested(50) }] },
      ],
      [
        'an app setting of an older snapshot',
        { appSettings: [{ key: 'manifestSource', value: nested(50) }] },
      ],
    ])(
      'rejects %s nested too deep, and clears nothing',
      async (_what, extra) => {
        const { profile, ...legacyStores } = extra as {
          profile?: unknown
        } & Record<string, unknown>
        const snapshotJson = JSON.stringify({
          metadata,
          data: { ...legacyStores },
          ...(profile !== undefined && { profile }),
        })

        await expect(
          importDatabaseSnapshot(snapshotJson, {
            clearExisting: true,
            profileSettings: [
              { key: 'manifestSource', parse: parseManifestSource },
            ],
          }),
        ).rejects.toThrow(/depth/)

        expect((await getWorkspaceFromDb('kept-ws')).id).toBe('kept-ws')
      },
    )

    it('rejects service metadata one level past the depth limit', async () => {
      let extension: unknown = true
      for (let i = 0; i < 10; i++) extension = { next: extension }
      const snapshotJson = JSON.stringify({
        metadata,
        data: {},
        profile: {
          installedApps: [
            {
              type: 'service',
              id: 'https://service.example.org/deep',
              metadata: { name: 'Service', parameters: [], extension },
              source: 'appstore',
              installedAt: '2026-12-01T00:00:00.000Z',
            },
          ],
        },
      })

      await expect(
        importDatabaseSnapshot(snapshotJson, { clearExisting: true }),
      ).rejects.toThrow(/depth/)
    })

    it('rejects a profile section that is not an object', async () => {
      const snapshotJson = JSON.stringify({ metadata, data: {}, profile: [] })

      await expect(importDatabaseSnapshot(snapshotJson)).rejects.toThrow(
        /[Pp]rofile/,
      )
    })
  })

  // #1071: edited built-in styles (presets) live in the profile database.
  // Snapshots carry them, and import merges them, as for installed apps.
  describe('edited built-in styles', () => {
    const BG = VisualPropertyName.NodeBackgroundColor
    const edited = (id: string, color: string): SharedStyle => {
      const preset = getBuiltinStyle(id)!
      return {
        ...preset,
        visualStyle: VisualStyleImpl.setDefault(preset.visualStyle, BG, color),
      }
    }
    const colorOf = async (id: string) =>
      (await readProfileStyle(id))?.visualStyle[BG].defaultValue
    const metadata = {
      version: 17,
      exportDate: new Date().toISOString(),
      exportVersion: 'test',
    }

    beforeEach(async () => {
      await deleteProfileDb()
    })

    afterEach(async () => {
      await deleteProfileDb()
    })

    it('round-trips edited presets through export → import', async () => {
      await putProfileStyle(edited(FALLBACK_STYLE_ID, '#123456'))

      const snapshotJson = await exportDatabaseSnapshot()
      expect(JSON.parse(snapshotJson).profile.styles).toHaveLength(1)
      await deleteProfileDb()

      const result = await importDatabaseSnapshot(snapshotJson, {
        clearExisting: true,
      })

      expect(result.success).toBe(true)
      expect(result.importedProfileStyles).toBe(1)
      expect(await colorOf(FALLBACK_STYLE_ID)).toBe('#123456')
    })

    it('merges on import: the snapshot’s preset wins, others are kept', async () => {
      await putProfileStyle(edited(FALLBACK_STYLE_ID, '#111111'))
      await putProfileStyle(edited('preset-dark', '#222222'))
      const snapshotJson = JSON.stringify({
        metadata,
        data: {},
        profile: {
          styles: [sharedStyleToRow(edited(FALLBACK_STYLE_ID, '#333333'))],
        },
      })

      await importDatabaseSnapshot(snapshotJson, { clearExisting: true })

      expect(await colorOf(FALLBACK_STYLE_ID)).toBe('#333333')
      expect(await colorOf('preset-dark')).toBe('#222222')
    })

    // Review on #1077: the import reloads only its own tab; other tabs
    // re-read the presets it wrote
    it('tells the other tabs about each imported preset', async () => {
      vi.mocked(announceProfileStyleChange).mockClear()
      const snapshotJson = JSON.stringify({
        metadata,
        data: {},
        profile: {
          styles: [
            sharedStyleToRow(edited(FALLBACK_STYLE_ID, '#333333')),
            sharedStyleToRow(edited('preset-dark', '#444444')),
          ],
        },
      })

      await importDatabaseSnapshot(snapshotJson)

      expect(
        vi.mocked(announceProfileStyleChange).mock.calls.map(([id]) => id),
      ).toEqual([FALLBACK_STYLE_ID, 'preset-dark'])
    })

    // #1070: favorites live beside the edited presets
    it('round-trips a favorite', async () => {
      await putProfileStyle({
        ...edited(FALLBACK_STYLE_ID, '#123456'),
        id: 'my-favorite',
        name: 'Mine',
        kind: 'workspace',
        favorite: true,
        createdAt: 9,
      })

      const snapshotJson = await exportDatabaseSnapshot()
      await deleteProfileDb()
      const result = await importDatabaseSnapshot(snapshotJson, {
        clearExisting: true,
      })

      expect(result.importedProfileStyles).toBe(1)
      expect(await readProfileStyle('my-favorite')).toEqual(
        expect.objectContaining({ name: 'Mine', favorite: true }),
      )
      expect(announceProfileStyleChange).toHaveBeenCalledWith('my-favorite')
    })

    // Review on #1083: names are unique, case-insensitively
    it('renames an imported favorite whose name a favorite here has', async () => {
      const favorite = (id: string, name: string): SharedStyle => ({
        ...edited(FALLBACK_STYLE_ID, '#123456'),
        id,
        name,
        kind: 'workspace',
        favorite: true,
        createdAt: 9,
      })
      await putProfileStyle(favorite('mine', 'Lab'))
      const snapshotJson = JSON.stringify({
        metadata,
        data: {},
        profile: {
          styles: [
            sharedStyleToRow(favorite('theirs', 'lab')),
            // Same id as one here: replaced, so its name is not a clash
            sharedStyleToRow(favorite('mine', 'Lab')),
          ],
        },
      })

      await importDatabaseSnapshot(snapshotJson)

      expect((await readProfileStyle('mine'))?.name).toBe('Lab')
      expect((await readProfileStyle('theirs'))?.name).toBe('lab 2')
    })

    const favoriteStyle = (id: string, color: string): SharedStyle => ({
      ...edited(FALLBACK_STYLE_ID, color),
      id,
      name: `Favorite ${id}`,
      kind: 'workspace',
      favorite: true,
      createdAt: 9,
    })

    // Review on #1083: a tab booting between the import's binding rows and
    // its profile rows would find the bindings orphaned and repair them to
    // Minimal. The profile styles are written first, each under its lock.
    it('writes the profile styles before the workspace rows, under each style lock', async () => {
      let release: () => void = () => {}
      const held = withStyleWriteLock(
        'fav-1',
        () =>
          new Promise<void>((resolve) => {
            release = resolve
          }),
      )
      const snapshotJson = JSON.stringify({
        metadata,
        data: {
          [ObjectStoreNames.StyleBindings]: [
            { id: 'net-1', styleId: 'fav-1', bypasses: [] },
          ],
        },
        profile: { styles: [sharedStyleToRow(favoriteStyle('fav-1', '#1'))] },
      })

      const importing = importDatabaseSnapshot(snapshotJson)
      await new Promise((resolve) => setTimeout(resolve, 30))
      expect(await getStyleBindingFromDb('net-1')).toBeUndefined()
      expect(await readProfileStyle('fav-1')).toBeUndefined()

      release()
      await held
      await importing
      expect(await readProfileStyle('fav-1')).toBeDefined()
      expect((await getStyleBindingFromDb('net-1'))?.styleId).toBe('fav-1')
    })

    // Review on #1083: restoring a workspace style whose id is now a
    // favorite here must not let the favorite's content replace it
    it('gives a restored workspace style a new id when a favorite here has its id', async () => {
      await putProfileStyle(favoriteStyle('shared-id', '#0000FF'))
      const snapshotJson = JSON.stringify({
        metadata,
        data: {
          [ObjectStoreNames.SharedStyles]: [
            sharedStyleToRow({
              ...favoriteStyle('shared-id', '#FF0000'),
              favorite: undefined,
              name: 'Restored',
            }),
          ],
          [ObjectStoreNames.StyleBindings]: [
            { id: 'net-1', styleId: 'shared-id', bypasses: [] },
          ],
        },
      })

      await importDatabaseSnapshot(snapshotJson, { clearExisting: true })

      const binding = await getStyleBindingFromDb('net-1')
      expect(binding?.styleId).not.toBe('shared-id')
      const restored = await getSharedStyleFromDb(binding!.styleId)
      expect(restored?.name).toBe('Restored')
      expect(restored?.visualStyle[BG].defaultValue).toBe('#FF0000')
      expect(await getSharedStyleFromDb('shared-id')).toBeUndefined()
      expect(await colorOf('shared-id')).toBe('#0000FF')
    })

    // Review on #1083: the two databases are read at different moments; a
    // bound style missing from both sections is read again
    it('exports a bound favorite the profile read missed', async () => {
      await putProfileStyle(favoriteStyle('fav-1', '#123456'))
      await putStyleBindingToDb({
        networkId: 'net-1',
        styleId: 'fav-1',
        bypasses: {},
      })
      vi.mocked(readProfileStyles).mockResolvedValueOnce([])

      const snapshot = JSON.parse(await exportDatabaseSnapshot())

      expect(
        snapshot.profile.styles.map((row: { id: string }) => row.id),
      ).toContain('fav-1')
    })

    it('skips unreadable rows and styles that are neither presets nor favorites', async () => {
      const snapshotJson = JSON.stringify({
        metadata,
        data: {},
        profile: {
          styles: [
            sharedStyleToRow(edited(FALLBACK_STYLE_ID, '#123456')),
            sharedStyleToRow({
              ...edited('preset-dark', '#000000'),
              id: 'my-style',
              kind: 'workspace',
            }),
            { id: 'preset-dark', name: 'Dark', kind: 'builtin' },
            'not a row',
          ],
        },
      })

      const result = await importDatabaseSnapshot(snapshotJson)

      expect(result.importedProfileStyles).toBe(1)
      expect((await readProfileStyles()).map((style) => style.id)).toEqual([
        FALLBACK_STYLE_ID,
      ])
    })

    it('rejects profile styles that are not a list', async () => {
      const snapshotJson = JSON.stringify({
        metadata,
        data: {},
        profile: { styles: { [FALLBACK_STYLE_ID]: {} } },
      })

      await expect(importDatabaseSnapshot(snapshotJson)).rejects.toThrow(
        /[Pp]rofile styles/,
      )
    })
  })

  // Browser-level settings travel only in snapshots whose caller lists them
  // (the user's Export Database Snapshot), each checked by its owner's parse.
  describe('profile settings', () => {
    const SOURCE = { type: 'url', url: 'https://apps.example.org/apps.json' }
    // A stand-in for a feature's setting: keeps `name`, drops anything else.
    const parseColor = (value: unknown): unknown =>
      typeof value === 'object' &&
      value !== null &&
      typeof (value as { name?: unknown }).name === 'string'
        ? { name: (value as { name: string }).name }
        : undefined
    const LISTED: SnapshotProfileSetting[] = [
      { key: 'manifestSource', parse: parseManifestSource },
      { key: 'color', parse: parseColor },
    ]
    const metadata = {
      version: 15,
      exportDate: new Date().toISOString(),
      exportVersion: 'test',
    }

    beforeEach(async () => {
      await deleteProfileDb()
    })

    afterEach(async () => {
      await deleteProfileDb()
    })

    it('leaves settings out of a snapshot whose caller lists none, as crash reports do', async () => {
      await putProfileSetting('manifestSource', SOURCE)

      const snapshot = JSON.parse(await exportDatabaseSnapshot())

      expect(snapshot.profile.settings).toBeUndefined()
      expect(JSON.stringify(snapshot)).not.toContain('apps.example.org')
    })

    it('exports the listed settings as their parse returns them', async () => {
      await putProfileSetting('manifestSource', SOURCE)
      await putProfileSetting('color', { name: 'blue', secret: 'x' })
      await putProfileSetting('unlisted', 'not exported')

      const snapshot = JSON.parse(
        await exportDatabaseSnapshot({ profileSettings: LISTED }),
      )

      expect(snapshot.profile.settings).toEqual({
        manifestSource: SOURCE,
        color: { name: 'blue' },
      })
    })

    it('leaves out a stored setting its parse rejects', async () => {
      await putProfileSetting('manifestSource', { type: 'ftp' })

      const snapshot = JSON.parse(
        await exportDatabaseSnapshot({ profileSettings: LISTED }),
      )

      expect(snapshot.profile.settings).toEqual({})
    })

    it('round-trips the listed settings, replacing current values', async () => {
      await putProfileSetting('manifestSource', SOURCE)
      await putProfileSetting('color', { name: 'blue' })
      const snapshotJson = await exportDatabaseSnapshot({
        profileSettings: LISTED,
      })
      await putProfileSetting('color', { name: 'red' })
      await deleteProfileDb()
      await putProfileSetting('color', { name: 'red' })

      const result = await importDatabaseSnapshot(snapshotJson, {
        clearExisting: true,
        profileSettings: LISTED,
      })

      expect(result.success).toBe(true)
      expect(result.importedSettings?.sort()).toEqual([
        'color',
        'manifestSource',
      ])
      expect(await getProfileSetting('manifestSource')).toEqual(SOURCE)
      expect(await getProfileSetting('color')).toEqual({ name: 'blue' })
    })

    it('keeps a current setting the snapshot lacks or carries invalid', async () => {
      await putProfileSetting('manifestSource', SOURCE)
      await putProfileSetting('color', { name: 'red' })
      const snapshotJson = JSON.stringify({
        metadata,
        data: {},
        profile: { settings: { manifestSource: { type: 'ftp' } } },
      })

      const result = await importDatabaseSnapshot(snapshotJson, {
        profileSettings: LISTED,
      })

      expect(result.importedSettings).toBeUndefined()
      expect(await getProfileSetting('manifestSource')).toEqual(SOURCE)
      expect(await getProfileSetting('color')).toEqual({ name: 'red' })
    })

    it('imports no settings when the caller lists none', async () => {
      const snapshotJson = JSON.stringify({
        metadata,
        data: {},
        profile: { settings: { manifestSource: SOURCE } },
      })

      await importDatabaseSnapshot(snapshotJson)

      expect(await getProfileSetting('manifestSource')).toBeUndefined()
    })

    it('reads only listed keys, so the file cannot reach other settings or Object.prototype', async () => {
      const snapshotJson = `{"metadata":${JSON.stringify(metadata)},"data":{},"profile":{"settings":{"__proto__":{"polluted":true},"unlisted":"x","color":{"name":"blue"}}}}`

      await importDatabaseSnapshot(snapshotJson, { profileSettings: LISTED })

      expect(({} as Record<string, unknown>).polluted).toBeUndefined()
      expect(await getProfileSetting('unlisted')).toBeUndefined()
      expect(await getProfileSetting('__proto__')).toBeUndefined()
      expect(await getProfileSetting('color')).toEqual({ name: 'blue' })
    })

    it('restores the catalog source of a snapshot made before #1026', async () => {
      const snapshotJson = JSON.stringify({
        metadata,
        data: {
          appSettings: [
            { key: 'manifestSource', value: SOURCE },
            { key: 'color', value: { name: 'green' } },
          ],
        },
      })

      await importDatabaseSnapshot(snapshotJson, { profileSettings: LISTED })

      expect(await getProfileSetting('manifestSource')).toEqual(SOURCE)
      expect(await getProfileSetting('color')).toEqual({ name: 'green' })
    })
  })

  describe('snapshot fidelity (regression: R2-6/7/8/14)', () => {
    it('round-trips Maps and Dates through export → import (R2-6)', async () => {
      await putUndoRedoStackToDb('fidelity-net', {
        undoStack: [
          {
            undoCommand: 'SET_BYPASS_MAP' as any,
            description: 'move nodes',
            undoParams: [new Map([['n1', { x: 1, y: 2 }]])],
            redoParams: [],
          },
        ],
        redoStack: [],
      })
      await putNetworkSummaryToDb({
        externalId: 'fidelity-net',
        name: 'Fidelity',
        creationTime: new Date('2026-01-02T03:04:05Z'),
        modificationTime: new Date('2026-02-03T04:05:06Z'),
      } as any)

      const snapshotJson = await exportDatabaseSnapshot()

      const db = await getDb()
      await db.table(ObjectStoreNames.UndoStacks).clear()
      await db.table(ObjectStoreNames.Summaries).clear()

      const result = await importDatabaseSnapshot(snapshotJson)
      expect(result.success).toBe(true)

      const restored = await getUndoRedoStackFromDb('fidelity-net')
      const param = restored?.undoRedoStack?.undoStack[0].undoParams[0]
      expect(param).toBeInstanceOf(Map)
      expect((param as Map<string, any>).get('n1')).toEqual({ x: 1, y: 2 })

      const summary = await getNetworkSummaryFromDb('fidelity-net')
      if (summary === undefined) {
        throw new Error('expected the imported summary to exist')
      }
      expect(summary.creationTime).toBeInstanceOf(Date)
      expect(summary.creationTime.toISOString()).toBe(
        '2026-01-02T03:04:05.000Z',
      )
    })

    it('stamps a snapshot format version (R2-14)', async () => {
      const snapshotJson = await exportDatabaseSnapshot()
      const snapshot = JSON.parse(snapshotJson)
      expect(snapshot.metadata.formatVersion).toBeGreaterThanOrEqual(2)
    })

    it('does not export dexie-observable internal tables (R2-7)', async () => {
      const snapshotJson = await exportDatabaseSnapshot()
      const snapshot = JSON.parse(snapshotJson)
      const internalKeys = Object.keys(snapshot.data).filter((key) =>
        key.startsWith('_'),
      )
      expect(internalKeys).toEqual([])
    })

    it('ignores dexie-observable tables on import (R2-7)', async () => {
      const craftedSnapshot = JSON.stringify({
        metadata: {
          version: 9,
          exportDate: new Date().toISOString(),
          exportVersion: 'test',
        },
        data: {
          [ObjectStoreNames.CyNetworks]: [],
          _changes: [{ rev: 999999, source: 'foreign-tab', type: 1 }],
          _syncNodes: [{ id: 42, myRevision: 123, type: 'local' }],
        },
      })

      const result = await importDatabaseSnapshot(craftedSnapshot)
      expect(result.success).toBe(true)
      expect(result.importedCounts).not.toHaveProperty('_changes')
      expect(result.importedCounts).not.toHaveProperty('_syncNodes')

      const db = await getDb()
      const foreignChange = await db.table('_changes').get(999999)
      expect(foreignChange).toBeUndefined()
    })

    it('replace import clears networks absent from the snapshot (R2-8)', async () => {
      const keptNetwork: Network = {
        id: 'kept-network',
        nodes: [{ id: 'n1' }],
        edges: [],
      }
      await putNetworkToDb(keptNetwork)
      const snapshotJson = await exportDatabaseSnapshot()

      // A network created after the snapshot was taken — a true "replace
      // all existing data" import (the UI dialog's wording) must remove it
      const staleNetwork: Network = {
        id: 'stale-network',
        nodes: [{ id: 'n9' }],
        edges: [],
      }
      await putNetworkToDb(staleNetwork)

      const file = new File([snapshotJson], 'replace.json', {
        type: 'application/json',
      })
      const result = await importDatabaseSnapshotFromFile(file)
      expect(result.success).toBe(true)

      expect(await getNetworkFromDb('kept-network')).toBeDefined()
      expect(await getNetworkFromDb('stale-network')).toBeUndefined()
    })
  })

  describe('sanitizeRecord', () => {
    it('should sanitize normal records', () => {
      const record = { id: 'test', name: 'Test', value: 123 }
      const sanitized = sanitizeRecord(record)
      expect(sanitized).toEqual(record)
    })

    it('should remove dangerous keys', () => {
      const record = {
        id: 'test',
        __proto__: { polluted: true },
        constructor: {},
      }
      const sanitized = sanitizeRecord(record)
      // Check that dangerous keys are not present as own properties
      expect(Object.prototype.hasOwnProperty.call(sanitized, '__proto__')).toBe(
        false,
      )
      expect(
        Object.prototype.hasOwnProperty.call(sanitized, 'constructor'),
      ).toBe(false)
      // Verify safe keys are still present
      expect(sanitized.id).toBe('test')
    })

    it('should sanitize nested objects', () => {
      const record = {
        id: 'test',
        nested: {
          __proto__: { polluted: true },
          value: 'safe',
        },
      }
      const sanitized = sanitizeRecord(record)
      expect(sanitized.nested.value).toBe('safe')
      // Check that dangerous keys are not present as own properties in nested object
      expect(
        Object.prototype.hasOwnProperty.call(sanitized.nested, '__proto__'),
      ).toBe(false)
    })

    it('should handle arrays', () => {
      const record = {
        id: 'test',
        items: [{ value: 1 }, { value: 2 }],
      }
      const sanitized = sanitizeRecord(record)
      expect(Array.isArray(sanitized.items)).toBe(true)
      expect(sanitized.items.length).toBe(2)
    })
  })
})
