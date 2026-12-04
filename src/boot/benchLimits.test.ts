// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { defaultAppConfig } from '@/AppConfigContext'

import { withBenchLimits } from './benchLimits'

describe('withBenchLimits', () => {
  it('returns the config unchanged when the benchmark set no limits', () => {
    expect(withBenchLimits(defaultAppConfig, undefined)).toBe(defaultAppConfig)
    expect(withBenchLimits(defaultAppConfig, null)).toBe(defaultAppConfig)
    expect(withBenchLimits(defaultAppConfig, 'big')).toBe(defaultAppConfig)
  })

  it('raises both size limits', () => {
    const config = withBenchLimits(defaultAppConfig, {
      maxNetworkElementsThreshold: 200_000,
      maxEdgeCountThreshold: 150_000,
    })
    expect(config.maxNetworkElementsThreshold).toBe(200_000)
    expect(config.maxEdgeCountThreshold).toBe(150_000)
    expect(config.ndexBaseUrl).toBe(defaultAppConfig.ndexBaseUrl)
    expect(defaultAppConfig.maxNetworkElementsThreshold).toBe(20_000)
  })

  it('takes only the size limits, and only positive finite numbers', () => {
    const config = withBenchLimits(defaultAppConfig, {
      maxNetworkElementsThreshold: '200000',
      maxEdgeCountThreshold: Number.POSITIVE_INFINITY,
      maxNetworkFileSize: 1,
      ndexBaseUrl: 'https://example.org',
    })
    expect(config).toBe(defaultAppConfig)

    const one = withBenchLimits(defaultAppConfig, {
      maxNetworkElementsThreshold: 150_000,
      maxEdgeCountThreshold: -1,
    })
    expect(one.maxNetworkElementsThreshold).toBe(150_000)
    expect(one.maxEdgeCountThreshold).toBe(
      defaultAppConfig.maxEdgeCountThreshold,
    )
  })

  it('takes a WebGL threshold of 0 or more', () => {
    expect(
      withBenchLimits(defaultAppConfig, { webglMinElements: 0 })
        .webglMinElements,
    ).toBe(0)
    expect(
      withBenchLimits(defaultAppConfig, { webglMinElements: 10_000 })
        .webglMinElements,
    ).toBe(10_000)
    expect(withBenchLimits(defaultAppConfig, { webglMinElements: -1 })).toBe(
      defaultAppConfig,
    )
  })

  it('takes an edge release schedule: points, none, or a period', () => {
    const releases = (value: unknown) =>
      withBenchLimits(defaultAppConfig, { framedLoadEdgeReleases: value })
        .framedLoadEdgeReleases
    expect(releases([0.25, 0.5, 30_000])).toEqual([0.25, 0.5, 30_000])
    expect(releases([])).toEqual([])
    expect(releases({ everyMs: 500, other: 1 })).toEqual({ everyMs: 500 })
    for (const bad of [[0.5, 0], [-1], ['0.5'], { everyMs: 0 }, {}, 0.5]) {
      expect(
        withBenchLimits(defaultAppConfig, { framedLoadEdgeReleases: bad }),
      ).toBe(defaultAppConfig)
    }
  })
})
