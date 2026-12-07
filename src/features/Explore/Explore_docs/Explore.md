# Explore (experimental)

## Overview

A built-in tab of the right pane that turns a network's tables into
interactive UI rendered by [OpenUI](https://www.openui.com/)
(`@openuidev/react-lang`, pinned to 1.3.0). It is a prototype for deciding
whether generative UI is worth keeping, and whether it should become a
Module Federation app with an LLM API in the App API. It is off by default:
**Analysis → Explore (experimental)** turns it on (and shows it) or off.

Two ways in:

- **Chart from columns** (`presets.ts`): table, chart type, columns. The
  OpenUI program is built from a template, so it renders at once with no LLM
  call. With **Extra requirements** filled in, the same program is sent to the
  LLM as a starting point together with the text.
- **Describe what you want**: the LLM writes the program from the request.

The LLM is the one set up in **LLM Query Options** (OpenAI, Ollama or a
custom OpenAI-compatible endpoint), called from the browser through
`streamChatCompletion` in `src/features/LLMQuery/api/chatgpt.ts`, which reuses
that feature's endpoint checks and key handling.

## How a panel is produced

```
ExplorePanel ──preset──▶ buildPresetProgram ─────────────┐
     │                                                    ▼
     └──LLM──▶ buildSystemPrompt(exploreLibrary)  ──▶  OpenUI Lang program
               buildUserMessage(table summaries,           │ (store: exploreStore)
                                start program, request)    ▼
                                         <Renderer library={exploreLibrary}>
                                                           │
                       charts & buttons read TableStore, select through
                       selectionApi, write the style through visualStyleApi
```

The program never contains data. Components get table and column _names_ and
read the values from the stores themselves, so a chart follows the table as
it changes, and the LLM never needs to see a value.

## Directory map

| Path                         | What                                                                                                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `openui/`                    | The only import path for OpenUI (see Security)                                                                                         |
| `library/exploreLibrary.tsx` | The component library: the only components a program can render, with zod schemas. Argument order = key order                          |
| `library/charts/`            | Histogram, Scatter (also volcano), BarChart, BoxPlot: visx axes + d3 scales, hover tooltips, click/drag to select, selection highlight |
| `library/controls.tsx`       | Slider (bound to a `$variable`), SelectButton, FilterButton, StyleButton (with confirmation)                                           |
| `library/chartKit.tsx`       | Shared chart plumbing: current table, selection, width, brush, tooltip                                                                 |
| `actions/networkActions.ts`  | Everything a panel can do to the network                                                                                               |
| `model/`                     | Pure code: column reading, table summary, rules, presets, prompt                                                                       |
| `store/exploreStore.ts`      | Generated panels per network and the builder draft (not persisted)                                                                     |
| `components/`                | `ExplorePanel`, `ExploreResultCard`, `generate.ts` (streaming, cancel)                                                                 |

The on/off setting is `ExploreSettingsStore` in `src/data/hooks/stores/`,
because `app-api/core/panelApi.ts` lists the right pane's tabs outside React.
`panel.open('right', 'explore')` works while it is on.

## Actions

| Component                                  | Does                                                                            | Guard                                                                                                              |
| ------------------------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| chart click / drag                         | `selectionApi.exclusiveSelect`                                                  | none needed: selection changes no data                                                                             |
| `SelectButton(label, Rule)`                | selects what passes the rule (`evaluateFilter`, the FILTER tab's own evaluator) | rule validated (`ruleProblem`)                                                                                     |
| `FilterButton(label, Rule, name)`          | adds a FILTER tab filter, selects it in the tab, opens the tab                  | not applied; the user applies it                                                                                   |
| `StyleButton(label, target, column, kind)` | continuous or discrete mapping through `visualStyleApi`                         | confirmation dialog; one undo entry per property with the full previous and new mapping (`SET_CONTINUOUS_MAPPING`) |

`Rule(table, column, op, value, value2?)` is shared by Select and Filter so
both act on the same elements. `value` may be a `$variable`, so a slider can
drive it.

## Security

- **Rendering:** OpenUI only instantiates components registered in
  `exploreLibrary`; props are checked against their zod schemas, and unknown
  components are dropped and reported (`onError`). No component renders HTML:
  `Text` and `Note` render plain text. A component that still throws is caught
  by an error boundary around each panel.
- **What the LLM sees:** `summarizeTable` sends column names and types, missing
  counts, numeric min/max and distinct counts. Never a cell value, so
  unpublished data stays in the browser and text planted in a cell (a
  prompt-injection attempt in a shared network) cannot reach the prompt.
  Column names are sent inside fenced JSON. Column names longer than 120
  characters are left out, and at most 150 columns are sent.
- **Injection through column names** can still steer the model; what it can
  produce is limited to the library: selection (harmless), a filter the user
  must apply, and a style change the user must confirm and can undo.
- **No REGEX** in rules (`RULE_OPS`): a model-written pattern could take
  exponential time on a crafted value.
- **Rows are read with `Object.hasOwn`** (`cellValue`): a column named
  `__proto__` reads nothing rather than `Object.prototype`.
- **Remote code:** in development builds react-lang's entry module loads its
  Inspect widget from `cdn.jsdelivr.net/npm/@openuidev/devtools@0` (a floating
  tag). `openui/noRemoteDevtools.ts` sets react-lang's own opt-out flag before
  react-lang runs; import OpenUI only through `openui/index.ts`. Production
  builds drop the widget regardless.
- **Telemetry:** `@openuidev/lang-core` has PostHog telemetry. The runtime part
  does nothing in a browser (`detectRuntime` returns nothing when `window`
  exists) and is opt-in (`OPENUI_RUNTIME_TELEMETRY_ENABLED`). Its install
  script is not run by npm here (`allowScripts`); setting
  `OPENUI_TELEMETRY_DISABLED=1` turns it off where scripts do run.
- **Limits:** request text 2,000 characters, reply 16,000 tokens (on OpenAI's reasoning models this includes the hidden reasoning; the cap is sent as `max_completion_tokens` to OpenAI and `max_tokens` to other endpoints), scatter plots
  draw at most 5,000 points, bar charts 50 bars, box plots 12 groups.

## Adding a component

1. Write the React component (read data with the `chartKit` hooks, act through
   `actions/networkActions.ts`).
2. `defineComponent` it in `exploreLibrary.tsx` with a zod schema (bounded
   strings and numbers, enums for anything that is a choice) and a
   description the model can act on; add its `.ref` to the containers.
3. Add it to `createLibrary`. The system prompt picks it up automatically.
4. Test it in `exploreLibrary.spec.tsx` by rendering a program with it.

## Not done (prototype)

- Generated panels are not saved: they are gone after a reload. A program is
  short text and could be stored in a CX2 aspect (validated on load).
- No refinement loop ("make the bins wider" on an existing panel).
- Charts read the current network, not the active subnetwork view of a
  hierarchy.
- Node size maps width and height separately: two undo steps.
