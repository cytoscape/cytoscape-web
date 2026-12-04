import type { AppConfig } from '@/AppConfigContext'

/**
 * Window property that `scripts/bench-full-app.mjs` sets in an init script,
 * before the app loads, to open a network above the size limits of
 * `src/assets/config.json`. Nothing in the app sets it, so users keep the
 * configured limits.
 */
export const BENCH_LIMITS_PROPERTY = '__cywebBenchLimits'

const LIMIT_KEYS = [
  'maxNetworkElementsThreshold',
  'maxEdgeCountThreshold',
] as const

/**
 * `config` with the size limits the benchmark set. Takes only those two
 * keys, and only positive finite numbers, plus `webglMinElements` when it
 * is a finite number of 0 or more; returns `config` itself when there is
 * nothing to take.
 */
export const withBenchLimits = (
  config: AppConfig,
  limits: unknown,
): AppConfig => {
  if (typeof limits !== 'object' || limits === null) return config
  const given = limits as Record<string, unknown>
  const taken: Partial<Pick<AppConfig, (typeof LIMIT_KEYS)[number]>> = {}
  for (const key of LIMIT_KEYS) {
    const value = given[key]
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      taken[key] = value
    }
  }
  // 0 is meaningful here: it turns WebGL off, to compare against the canvas
  const webgl = given.webglMinElements
  const webglTaken: Partial<Pick<AppConfig, 'webglMinElements'>> =
    typeof webgl === 'number' && Number.isFinite(webgl) && webgl >= 0
      ? { webglMinElements: webgl }
      : {}
  return Object.keys(taken).length === 0 && Object.keys(webglTaken).length === 0
    ? config
    : { ...config, ...taken, ...webglTaken }
}
