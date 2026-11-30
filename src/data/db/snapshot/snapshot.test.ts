import { afterEach, beforeEach, describe, expect, it } from 'vitest'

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
  getUndoRedoStackFromDb,
  getAppSettingFromDb,
  getWorkspaceFromDb,
  initializeDb,
  ObjectStoreNames,
  putAppSettingToDb,
  putNetworkSummaryToDb,
  WORKSPACE_RESTORE_APP_NOTICE_KEY,
  putNetworkToDb,
  putTablesToDb,
  putUndoRedoStackToDb,
  putWorkspaceToDb,
} from '../index'
/**
 * Tests for database snapshot import/export functionality
 */
import {
  exportDatabaseSnapshot,
  importDatabaseSnapshot,
  importDatabaseSnapshotFromFile,
} from './index'
import {
  MAX_SNAPSHOT_SIZE_BYTES,
  sanitizeRecord,
  validateSnapshotFile,
  validateSnapshotStructure,
} from './snapshotValidator'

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

    it('excludes transient workspaceRestoreAppNotice from export and import', async () => {
      await putAppSettingToDb('manifestSource', {
        type: 'url',
        url: 'https://example.org/apps.json',
      })
      await putAppSettingToDb(WORKSPACE_RESTORE_APP_NOTICE_KEY, [
        { name: 'Foo', reason: 'origin-blocked' },
      ])

      const snapshotJson = await exportDatabaseSnapshot()
      const snapshot = JSON.parse(snapshotJson)
      const exportedSettings = snapshot.data[ObjectStoreNames.AppSettings] ?? []
      expect(
        exportedSettings.some(
          (row: { key: string }) =>
            row.key === WORKSPACE_RESTORE_APP_NOTICE_KEY,
        ),
      ).toBe(false)
      expect(
        exportedSettings.some(
          (row: { key: string }) => row.key === 'manifestSource',
        ),
      ).toBe(true)

      // Also ensure an externally crafted snapshot containing the transient key
      // does not import it into IndexedDB.
      await deleteDb()
      await initializeDb()
      const craftedSnapshot = JSON.stringify({
        metadata: {
          version: 14,
          exportDate: new Date().toISOString(),
          exportVersion: 'test',
        },
        data: {
          [ObjectStoreNames.AppSettings]: [
            {
              key: 'manifestSource',
              value: { type: 'url', url: 'https://example.org/apps.json' },
            },
            {
              key: WORKSPACE_RESTORE_APP_NOTICE_KEY,
              value: [{ name: 'Foo', reason: 'origin-blocked' }],
            },
          ],
        },
      })

      const result = await importDatabaseSnapshot(craftedSnapshot)
      expect(result.success).toBe(true)
      expect(await getAppSettingFromDb('manifestSource')).toEqual({
        type: 'url',
        url: 'https://example.org/apps.json',
      })
      expect(
        await getAppSettingFromDb(WORKSPACE_RESTORE_APP_NOTICE_KEY),
      ).toBeUndefined()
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
