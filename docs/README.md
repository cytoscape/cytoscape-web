# Documentation Directory Overview

This directory contains all project documentation for Cytoscape Web. Documents are organized by purpose and intended audience.

## How to Navigate

| Starting Point                         | When to Use                                                                 |
| -------------------------------------- | --------------------------------------------------------------------------- |
| [`guides/README.md`](guides/README.md) | Core Developer's Guide — the index for human contributors; start here       |
| `AGENTS.md` (project root)             | Authoritative LLM context — architecture summary, commands, and conventions |
| `docs/` (this directory)               | Detailed reference — specifications, design docs, workflow templates        |
| `src/features/*_docs/`                 | Feature-level behavior docs — co-located with source code                   |

## Directory Map

| Directory                          | Audience    | Purpose                                               | Status       |
| ---------------------------------- | ----------- | ----------------------------------------------------- | ------------ |
| [specifications/](specifications/) | LLM + Human | Behavioral specs, validation rules, creation patterns | 16 documents |
| [prompts/](prompts/)               | LLM         | Workflow templates for LLM-assisted tasks             | 5 templates  |
| [design/](design/)                 | LLM + Human | Feature and subsystem design documents (incl. ADRs)   | In use       |
| [guides/](guides/)                 | Human       | Core Developer's Guide (index) and how-to guides      | Index only   |
| [images/](images/)                 | Both        | Screenshots and diagrams                              | 1 image      |

## Specifications

Precise behavioral rules and creation patterns that both humans and LLMs reference during implementation.

### Behavioral Specifications

| Document                                                                                  | Scope                                                                                                |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [ROUTING_SPECIFICATION.md](specifications/ROUTING_SPECIFICATION.md)                       | URL routing rules, navigation patterns, search parameter handling                                    |
| [EXTERNAL_INPUT_VALIDATION_POLICY.md](specifications/EXTERNAL_INPUT_VALIDATION_POLICY.md) | CX2 data validation requirements for all external inputs                                             |
| [DEBUG_GUIDE.md](specifications/DEBUG_GUIDE.md)                                           | Structured logging policy, debug namespaces, browser inspection                                      |
| [STARTUP_SPECIFICATION.md](specifications/STARTUP_SPECIFICATION.md)                       | Boot phase contract, failure policy, timing milestones                                               |
| [DIALOG_DISMISS_POLICY.md](specifications/DIALOG_DISMISS_POLICY.md)                       | Button-only dialog dismissal, the `CyDialog` wrapper, modal form popovers                            |
| [MULTIPLE_VISUAL_STYLES.md](specifications/MULTIPLE_VISUAL_STYLES.md)                     | Named visual style sets per network, the `cyWebVisualStyles` CX2 aspect, the workspace style library |
| [SHARED_VISUAL_STYLES.md](specifications/SHARED_VISUAL_STYLES.md)                         | Shared styles (#1060, in progress): style registry, network bindings, CX2 merge rules                |
| [MULTI_TAB_AWARENESS.md](specifications/MULTI_TAB_AWARENESS.md)                           | Cross-tab synchronization of the shared IndexedDB workspace                                          |
| [APP_PARAMETERS_SPECIFICATION.md](specifications/APP_PARAMETERS_SPECIFICATION.md)         | User-editable parameters for service apps, app-registered layouts and built-in layouts               |
| [EMBED_MODE_SPECIFICATION.md](specifications/EMBED_MODE_SPECIFICATION.md)                 | Read-only `/embed/<uuid>` route for iframes: URL contract, database scope, boot gating               |
| [HIERARCHY_FILTER_WIDGETS_ASPECT.md](specifications/HIERARCHY_FILTER_WIDGETS_ASPECT.md)   | Hierarchy Viewer `filterWidgets` aspect format and validation                                        |
| [VISUAL_PROPERTY_VALIDATION_SPEC.md](specifications/VISUAL_PROPERTY_VALIDATION_SPEC.md)   | Visual property validation for the CX2 validator (design proposal, not yet implemented)              |

### Creation Patterns

| Document                                                                                | Scope                                                                     |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [STORE_CREATION_PATTERN.md](specifications/STORE_CREATION_PATTERN.md)                   | How to create new Zustand stores (middleware tiers, persistence, testing) |
| [MODEL_CREATION_PATTERN.md](specifications/MODEL_CREATION_PATTERN.md)                   | How to create new domain models (interfaces, impl, barrel exports)        |
| [FEATURE_MODULE_CREATION_PATTERN.md](specifications/FEATURE_MODULE_CREATION_PATTERN.md) | How to create new feature modules (components, stores, docs, data-testid) |

## Prompts (LLM Workflow Templates)

Reusable prompt templates for LLM-driven development workflows.

| Template                                                                               | Purpose                                                      |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| [playwright-test-planner.md](prompts/playwright-test-planner.md)                       | Plan E2E test scenarios from browser exploration             |
| [playwright-test-generator.md](prompts/playwright-test-generator.md)                   | Generate Playwright test code from test plans                |
| [playwright-test-healer.md](prompts/playwright-test-healer.md)                         | Debug and fix failing Playwright tests                       |
| [code-quality-for-testing-behaviour.md](prompts/code-quality-for-testing-behaviour.md) | Add data-testid, behavior docs, lint, and clean up tech debt |
| [code-quality-testing-refactoring.md](prompts/code-quality-testing-refactoring.md)     | Extract hooks, add unit tests, lint for react-hooks rules    |

## Other Documents

| Document                               | Audience | Purpose                              |
| -------------------------------------- | -------- | ------------------------------------ |
| [privacy-policy.md](privacy-policy.md) | Human    | Cytoscape Web privacy policy (legal) |

## Feature Documentation Index

Behavior documentation co-located with source code in `src/features/`. Each `*_docs/` directory describes the feature's behavior, component structure, integration points, and design decisions.

### Core UI

| Feature             | Documentation                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------- |
| AppManager          | [AppManager.md](../src/features/AppManager/AppManager_docs/AppManager.md)                                     |
| FloatingToolBar     | [FloatingToolBar.md](../src/features/FloatingToolBar/FloatingToolBar_docs/FloatingToolBar.md)                 |
| Messages            | [Messages.md](../src/features/Messages/Messages_docs/Messages.md)                                             |
| PopupPanel          | [PopupPanel.md](../src/features/PopupPanel/PopupPanel_docs/PopupPanel.md)                                     |
| Login               | [Login.md](../src/features/Login/Login_docs/Login.md)                                                         |
| FeatureAvailability | [FeatureAvailability.md](../src/features/FeatureAvailability/FeatureAvailability_docs/FeatureAvailability.md) |
| Manual              | [Manual.md](../src/features/Manual/Manual_docs/Manual.md)                                                     |

### Network Visualization

| Feature         | Documentation                                                                                                                                                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NetworkPanel    | [NetworkPanel.md](../src/features/NetworkPanel/NetworkPanel_docs/NetworkPanel.md), [NetworkTab.md](../src/features/NetworkPanel/NetworkPanel_docs/NetworkTab.md), [NetworkTabs.md](../src/features/NetworkPanel/NetworkPanel_docs/NetworkTabs.md) |
| CyjsRenderer    | [CyjsRenderer.md](../src/features/NetworkPanel/CyjsRenderer/CyjsRenderer_docs/CyjsRenderer.md)                                                                                                                                                    |
| HierarchyViewer | [HierarchyViewer.md](../src/features/HierarchyViewer/HierarchyViewer_docs/HierarchyViewer.md)                                                                                                                                                     |
| LayoutTools     | [LayoutTools.md](../src/features/LayoutTools/LayoutTools_docs/LayoutTools.md)                                                                                                                                                                     |
| SummaryPanel    | [SummaryPanel.md](../src/features/SummaryPanel/SummaryPanel_docs/SummaryPanel.md)                                                                                                                                                                 |

### Data & Style

| Feature         | Documentation                                                                                                                                                                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TableBrowser    | [TableBrowser.md](../src/features/TableBrowser/TableBrowser_docs/TableBrowser.md)                                                                                                                                                                                   |
| TableDataLoader | [TableDataLoader.md](../src/features/TableDataLoader/TableDataLoader_docs/TableDataLoader.md)                                                                                                                                                                       |
| Vizmapper       | [Vizmapper.md](../src/features/Vizmapper/Vizmapper_docs/Vizmapper.md), [Forms.md](../src/features/Vizmapper/Forms/Forms_docs/Forms.md), [VisualPropertyRender.md](../src/features/Vizmapper/VisualPropertyRender/VisualPropertyRender_docs/VisualPropertyRender.md) |

### Workspace & Integration

| Feature       | Documentation                                                                                                                                                                                                                             |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace     | [Workspace.md](../src/features/Workspace/Workspace_docs/Workspace.md), [WorkspaceEditor.md](../src/features/Workspace/Workspace_docs/WorkspaceEditor.md), [SidePanel.md](../src/features/Workspace/SidePanel/SidePanel_docs/SidePanel.md) |
| MergeNetworks | [MergeNetworks.md](../src/features/MergeNetworks/MergeNetworks_docs/MergeNetworks.md)                                                                                                                                                     |
| ServiceApps   | [ServiceApps.md](../src/features/ServiceApps/ServiceApps_docs/ServiceApps.md)                                                                                                                                                             |
| LLMQuery      | [LLMQuery.md](../src/features/LLMQuery/LLMQuery_docs/LLMQuery.md)                                                                                                                                                                         |

### ToolBar Menus

| Feature        | Documentation                                                                                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ToolBar        | [ToolBar.md](../src/features/ToolBar/ToolBar_docs/ToolBar.md)                                                                                                            |
| AppMenu        | [AppMenu.md](../src/features/ToolBar/AppMenu/AppMenu_docs/AppMenu.md)                                                                                                    |
| DataMenu       | [DataMenu.md](../src/features/ToolBar/DataMenu/DataMenu_docs/DataMenu.md), [WorkspaceMenuItems.md](../src/features/ToolBar/DataMenu/DataMenu_docs/WorkspaceMenuItems.md) |
| EditMenu       | [EditMenu.md](../src/features/ToolBar/EditMenu/EditMenu_docs/EditMenu.md)                                                                                                |
| SelectMenu     | [SelectMenu.md](../src/features/ToolBar/SelectMenu/SelectMenu_docs/SelectMenu.md)                                                                                        |
| LayoutMenu     | [LayoutMenu.md](../src/features/ToolBar/LayoutMenu/LayoutMenu_docs/LayoutMenu.md)                                                                                        |
| AnalysisMenu   | [AnalysisMenu.md](../src/features/ToolBar/AnalysisMenu/AnalysisMenu_docs/AnalysisMenu.md)                                                                                |
| HelpMenu       | [HelpMenu.md](../src/features/ToolBar/HelpMenu/HelpMenu_docs/HelpMenu.md)                                                                                                |
| LicenseMenu    | [LicenseMenu.md](../src/features/ToolBar/HelpMenu/LicenseMenu_docs/LicenseMenu.md)                                                                                       |
| Search         | [Search.md](../src/features/ToolBar/Search/Search_docs/Search.md)                                                                                                        |
| NestedMenu     | [NestedMenu.md](../src/features/ToolBar/NestedMenu/NestedMenu_docs/NestedMenu.md)                                                                                        |
| RootMenuButton | [RootMenuButton.md](../src/features/ToolBar/RootMenuButton/RootMenuButton_docs/RootMenuButton.md)                                                                        |
