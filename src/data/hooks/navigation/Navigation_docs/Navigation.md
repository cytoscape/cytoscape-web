# Navigation Hooks

## Overview

This directory provides URL-driven navigation utilities and hooks that encode, decode, and synchronize application state with the browser URL. It enables deep-linking, back/forward navigation, and shareable stateful links across the app.

## Architecture

Navigation is organized around a small set of modules:

- `urlManager.ts`: Core URL state encode/decode and mutation utilities
- `useUrlNavigation.ts`: Hook wrapper that exposes imperative navigation helpers
- `NavigationFunctions.ts`: Typed function surface for common navigation actions
- `NavigationConfig.ts`: Centralized route/param configuration
- `networkLoadRequests.ts`: `requestNetworkLoad` lets code with no router (the App API) ask the editor to load a network; `WorkspaceEditor`'s `useUrlFollowsNetworkLoadRequest` answers by navigating to it, since the URL is the only network-load trigger. `noteLoadedNetworkSwitch` tells the editor an app moved on to a loaded network, so a load still running does not take over

The flow:

1. Features call navigation helpers from the hook or functions
2. Helpers compute the next URL based on current app state and config
3. `urlManager` encodes state into query/hash segments
4. Browser history is updated and listeners propagate changes

## Behavior

### URL State Synchronization

- Encodes selected network, view, table, panels, and other UI state
- Decodes incoming URLs to restore state on load
- Keeps history consistent for back/forward usage

### Declarative APIs

- High-level functions for common transitions (open network, toggle panel, select table row, etc.)
- Guards and normalization applied before updating the URL

### Guards and which calls skip them

`urlManager.navigateToNetwork` silently drops a call that comes within 300 ms of
the previous one, while the previous one is in progress (100 ms), that matches the
last path it remembers, or whose network is already in the real URL. A caller has
usually written `currentNetworkId` by then, so a dropped call leaves the store and
the URL naming different networks until the URL's load settles.

- `userInitiated: true`, for a direct click that names a network (the workspace
  row) or creates one (Data → New Network, `useAddLocalNetwork`): only the real-URL check applies. Remembered state cannot veto a click, and
  Back and Forward do not update that state. An app's `switchCurrentNetwork` to a
  network that has to load passes it too (`useUrlFollowsNetworkLoadRequest`).
- `force: true`, for a navigation whose loss leaves the URL naming a deleted
  network: no check applies.
- Neither, for other programmatic calls. Some flows navigate twice in a burst and rely on
  the second call being dropped, so the throttle stays for them.

### React Integration

- `useUrlNavigation` exposes callbacks and derived params
- Subscribes to URL changes and translates them to store updates
- Avoids infinite loops by comparing computed state and current URL

## Integration Points

- `stores/*`: Applies decoded URL state to domain/UI stores
- `features/*`: Features consume the hook to navigate without hand-coding URLs
- `boot/tabManager.ts`: Coordinates multi-tab/session behavior as needed

## Design Decisions

### Single Source of Truth for URL Logic

- All encoding/decoding lives in `urlManager` for consistency and testability

### Typed, Intent-Based Functions

- `NavigationFunctions` describes what the user intends (e.g., open view) rather than how to build the URL

### Non-Intrusive

- Feature components remain agnostic of URL details
- URL changes are side effects with strict guards and idempotent application

## Future Improvements

- Expand schema validation for URL params
- Improve error reporting for malformed links
- Add unit tests for round-trip encode/decode invariants
- Consider versioned URL schemas for long-term compatibility
