/**
 * Stops @openuidev/react-lang from auto-mounting its Inspect widget.
 *
 * In development builds react-lang's entry module, as a side effect, loads
 * `https://cdn.jsdelivr.net/npm/@openuidev/devtools@0/dist/devtools.browser.js`
 * (a floating major tag, re-fetched every five minutes) and runs it in the
 * page with the app's React. That is remote code nobody reviewed, running on
 * every developer's machine with the app's data and the LLM keys in reach.
 * Production builds drop the block, but dev servers should not run it either.
 *
 * react-lang skips the auto-mount when this global flag is already set, so it
 * must be set before react-lang's module body runs: import this module first,
 * through ./index.ts, never react-lang directly.
 */
const AUTO_MOUNT_FLAG = Symbol.for('openui.devtools.autoMount')

;(globalThis as Record<symbol, unknown>)[AUTO_MOUNT_FLAG] = true

export {}
