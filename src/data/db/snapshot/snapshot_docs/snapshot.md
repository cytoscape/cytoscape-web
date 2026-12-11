# Database Snapshot Documentation

## Overview

The database snapshot functionality allows users to create snapshots and restore the entire IndexedDB database, including all networks, tables, visual styles, views, and application state.

## Features

- **Full Database Export**: Exports all object stores as a single JSON file
- **Version Tracking**: Includes database schema version and app version in exports
- **Comprehensive Validation**: Validates snapshot structure, size, and content before import
- **Security**: Sanitizes imported data to prevent security vulnerabilities
- **Error Handling**: Detailed error reporting and partial import support

## Export

### Function: `exportDatabaseSnapshot()`

Exports the entire database as a JSON string.

```typescript
const snapshotJson = await exportDatabaseSnapshot()
```

**Returns**: `Promise<string>` - JSON string containing the database snapshot

**Export Format**:

```json
{
  "metadata": {
    "version": 7,
    "exportDate": "2025-01-XXT...",
    "exportVersion": "1.0.4"
  },
  "data": {
    "workspace": [...],
    "cyNetworks": [...],
    "cyTables": [...],
    // ... all object stores
  },
  "profile": {
    "installedApps": [...],
    "styles": [...],
    "settings": { "llmQueryOptions": {...}, "manifestSource": {...} }
  }
}
```

`profile.installedApps` holds this browser's installed apps, client and
service, from `cyweb-profile-db` (#1026). It is left out when the profile
database cannot be read.

Export reads `cyweb-db` and the profile database at different moments: a
style that a binding row names but neither section holds (a favorite moving
between the two databases meanwhile) is read again with `getStoredStyle` and
added where it belongs.

`profile.styles` holds the edited built-in styles (presets, #1071) and the
favorite styles (#1070) from `cyweb-profile-db`, in the `cyStyles` row shape.
They are styles like the workspace's, so a snapshot carries them; it is left
out when the
profile database cannot be read.

`profile.settings` holds browser-level settings, by key, and only those the
caller lists (`exportDatabaseSnapshot({ profileSettings })`). Each listed
setting is a `SnapshotProfileSetting`: its key, and a `parse` from the feature
that owns it, applied on export (so the file holds only valid values and
nothing a row picked up beside them) and again on import. Help › Developer ›
Export and Import Database Snapshot pass `SNAPSHOT_PROFILE_SETTINGS`
(`src/features/ToolBar/HelpMenu/snapshotProfileSettings.ts`): the LLM Query
provider, endpoint and model, and the App Manager's catalog source. Crash
reports and `exportApplicationState` pass none, so they carry no
`settings`: they leave the browser, and a custom LLM endpoint can be an
address the user would not send to the crash-report server. API keys are
never settings and are never in a snapshot.

### Function: `exportDatabaseSnapshotToFile(filename?)`

Exports the database and triggers a browser download.

```typescript
await exportDatabaseSnapshotToFile() // Uses default filename
await exportDatabaseSnapshotToFile('my-snapshot.json') // Custom filename
```

**Default Filename Format**: `cyweb-db-snapshot-{version}-{date}.json`

- Example: `cyweb-db-snapshot-1.0.4-2025-01-15.json`

## Import

### Function: `importDatabaseSnapshot(snapshotJson, options?)`

Imports a database snapshot from a JSON string.

```typescript
const result = await importDatabaseSnapshot(snapshotJson, {
  merge: false, // Replace existing data (default)
  skipConflicts: false, // Skip existing records when merge=true
  objectStores: undefined, // Import all stores (default)
})
```

**Parameters**:

- `snapshotJson`: `string` - JSON string containing the database snapshot
- `options`: `ImportOptions` (optional)
  - `merge`: `boolean` - If true, merge with existing data; if false, replace (default: false)
  - `skipConflicts`: `boolean` - Skip records that already exist (only when merge=true, default: false)
  - `objectStores`: `ObjectStoreNames[]` - Specific stores to import (default: all)

In a session held at the v14 schema (`usesLegacyStyleTable()`), import
throws before parsing or clearing anything. That schema has no `cyStyles` or
`cyStyleBindings` store, so the snapshot's styles would be dropped. A reload
retries the upgrade.

The profile section, and an older snapshot's `serviceApps` and
`appSettings`, are validated like the stores (`validateSnapshotStructure`:
shape, record count, nesting depth) and parsed before a replace-import
clears anything, so a snapshot that fails there leaves the current data
alone.

Installed apps are **merged** into the profile database: added or updated,
never removed, even when the import replaces `cyweb-db`. Each row is
sanitized and validated; an invalid one is skipped. They are merged only when
`objectStores` is not given. Listed settings (`profileSettings`) are
restored over the current values, each only when its `parse` accepts it; a
setting the snapshot lacks or carries invalid is left as it is. A snapshot
made before #1026 has its catalog source in `appSettings`, which import reads
for the listed `manifestSource`. A snapshot made before #1026 has them in
`workspace[].installedApps` and `serviceApps`; import converts those into
profile records. Edited built-in styles are merged the same way: each row is
sanitized and checked with `rowToSharedStyle`, rows that are neither presets
nor favorites are skipped, and the snapshot's version of a style replaces this
browser's while those it does not carry are kept. They are written before
any `cyweb-db` row, each under its style's write lock (`withStyleWriteLock`),
so a tab booting meanwhile never finds bindings to a favorite that is not
there yet. A `cyStyles` row whose id a favorite in this browser has gets a
new id, and the binding rows naming it follow, so the restored look is not
hidden by the favorite; a row the snapshot's own favorites carry is dropped
as their leftover copy. Each style written is announced
to the other tabs (`profileStyleChannel.ts`), since only the importing tab
reloads. A built-in row in an older
snapshot's `cyStyles` is imported as it is and then ignored and deleted at the
next boot. `cyweb-db` v15 has no `apps`, `serviceApps` or
`appSettings` store, so those are skipped as unknown stores, and the
workspace rows' `installedApps` field is not written back.

**Returns**: `Promise<ImportResult>`

```typescript
interface ImportResult {
  success: boolean
  importedCounts: Record<ObjectStoreNames, number>
  importedInstalledApps?: number // merged into the profile database
  importedSettings?: string[] // keys of the settings the import saved
  importedProfileStyles?: number // presets and favorites merged into the profile database
  skippedCounts?: Record<ObjectStoreNames, number>
  errors?: string[]
}
```

### Function: `importDatabaseSnapshotFromFile(file, options?)`

Imports a database snapshot from a File object.

**⚠️ Important**: This function will **clear all existing workspaces** in IndexedDB before importing the snapshot. All workspace data will be replaced with the imported snapshot data.

```typescript
const file = event.target.files[0]
const result = await importDatabaseSnapshotFromFile(file, {
  merge: false,
})
```

**Parameters**:

- `file`: `File` - File object containing the JSON snapshot
- `options`: `ImportOptions` (optional) - Same as `importDatabaseSnapshot`

**Returns**: `Promise<ImportResult>`

**Note**: Before importing, all workspaces in IndexedDB are automatically cleared to ensure a clean import state.

## Validation

### Pre-Import Validation

Before importing, the snapshot is validated for:

1. **File Validation**:
   - File size (max 100MB)
   - File extension (.json)
   - MIME type

2. **Structure Validation**:
   - Valid JSON format
   - Required metadata fields (version field is included but not validated)
   - Valid object store names
   - Array types for object store data
   - Record count limits (max 1M per store)
   - Object depth limits (max 10 levels)

3. **Security Validation**:
   - Prototype pollution prevention
   - Dangerous key detection
   - Circular reference detection

### Validation Errors

If validation fails, the import is rejected with detailed error messages:

```typescript
try {
  await importDatabaseSnapshot(snapshotJson)
} catch (error) {
  console.error('Import failed:', error.message)
  // Error messages are user-friendly and specific
}
```

## Security

### Sanitization

All imported records are automatically sanitized to prevent:

- **Prototype Pollution**: Removes `__proto__`, `constructor`, `prototype` keys
- **Code Injection**: Validates all object properties
- **Circular References**: Detects and prevents infinite loops

### Limits

- **File Size**: Maximum 100MB
- **Records per Store**: Maximum 1,000,000
- **Object Depth**: Maximum 10 levels

See [Security Documentation](./security.md) for detailed security information.

## Usage Examples

### Basic Export

```typescript
import { exportDatabaseSnapshotToFile } from './db'

// Export and download
await exportDatabaseSnapshotToFile()
```

### Basic Import

```typescript
import { importDatabaseSnapshotFromFile } from './db'

// Import from file
const file = event.target.files[0]
const result = await importDatabaseSnapshotFromFile(file)

if (result.success) {
  console.log('Import successful!')
  console.log('Imported:', result.importedCounts)
} else {
  console.error('Import errors:', result.errors)
}
```

### Merge Import

```typescript
// Import and merge with existing data, skipping conflicts
const result = await importDatabaseSnapshot(snapshotJson, {
  merge: true,
  skipConflicts: true,
})
```

### Selective Import

```typescript
import { ObjectStoreNames } from './db'

// Import only specific stores
const result = await importDatabaseSnapshot(snapshotJson, {
  objectStores: [ObjectStoreNames.CyNetworks, ObjectStoreNames.CyTables],
})
```

## Error Handling

### Validation Errors

```typescript
try {
  await importDatabaseSnapshot(invalidSnapshot)
} catch (error) {
  // Validation failed before import
  if (error.message.includes('validation failed')) {
    // Handle validation error
  }
}
```

### Import Errors

```typescript
const result = await importDatabaseSnapshot(snapshotJson)

if (!result.success) {
  // Some records failed to import
  console.error('Errors:', result.errors)
  console.log('Partially imported:', result.importedCounts)
}
```

## Best Practices

1. **Always validate**: The import function validates automatically, but you can pre-validate if needed
2. **Export first**: Export your database before importing
3. **Check results**: Always check the `ImportResult` for errors
4. **Handle warnings**: Review validation warnings for potential issues
5. **Use transactions**: Import uses transactions automatically for safety

## Limitations

1. **Size Limits**: Files larger than 100MB are rejected
2. **Data Replacement**: Importing from file clears all existing workspaces in IndexedDB
3. **Browser Storage**: Limited by browser's IndexedDB quota
4. **Performance**: Large imports may take time

**Note**: Version validation has been removed. Snapshots with any version number will be accepted during import.

## Troubleshooting

### Import Fails with "Validation Failed"

- Check that the snapshot file is valid JSON
- Verify the snapshot has required `metadata` and `data` fields
- Note: Version compatibility is not checked - any version number is accepted

### Import Partially Succeeds

- Check `result.errors` for specific record failures
- Some records may be invalid while others import successfully
- Review logs for detailed error information

### File Too Large

- Reduce the amount of data in the database before export
- Consider exporting specific object stores only
- The 100MB limit is a security measure and cannot be bypassed

## Testing

See `src/db/snapshot/snapshot.test.ts` for comprehensive test coverage including:

- Export functionality
- Import functionality
- Validation tests
- Security tests
- Error handling tests

## References

- [Metadata Documentation](./metadata.md)
- [Security Documentation](./security.md)
- [Manual Export Guide](./manual_export.md)
- [Implementation Comparison](./snapshot_implementation_comparison.md)
