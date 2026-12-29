// @vitest-environment node
import { readdirSync, readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

import { createVisualStyle } from '../../VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '../../VisualStyleModel/impl/visualStyleImpl'
import { PRESET_VISUAL_STYLES } from '../../VisualStyleModel/impl/presetVisualStyles'
import {
  DEFAULT_STYLE_DEPENDENCIES,
  STYLE_DEPENDENCY_NAMES,
} from '../../VisualStyleModel/impl/styleDependenciesImpl'
import { VisualPropertyName } from '../../VisualStyleModel/VisualPropertyName'
import { VisualPropertyValueTypeName } from '../../VisualStyleModel/VisualPropertyValueTypeName'
import { ValueTypeName } from '../../TableModel'
import { createCyNetworkFromCx2 } from './converter'
import { exportCyNetworkToCx2 } from './exporter'
import { splitBypasses } from '../../VisualStyleModel/impl/sharedStyleImpl'
import { bypassedChartSlots, styleFingerprint } from './styleFingerprint'

const VALID_DIR = path.resolve(__dirname, '../../../../test/fixtures/cx2/valid')

const fixturesWithStyle = readdirSync(VALID_DIR)
  .filter((file) => file.endsWith('.cx2'))
  .filter((file) => {
    const cx = JSON.parse(readFileSync(path.join(VALID_DIR, file), 'utf8'))
    return (
      Array.isArray(cx) &&
      cx.some((aspect: Record<string, unknown>) => 'visualProperties' in aspect)
    )
  })

/** A continuous colour mapping on `score` whose lower boundary is `minColor`. */
const continuousStyle = (minColor: string) =>
  VisualStyleImpl.setContinuousMappingValues(
    VisualStyleImpl.createContinuousMapping(
      createVisualStyle(),
      VisualPropertyName.NodeBackgroundColor,
      VisualPropertyValueTypeName.Color,
      'score',
      [0, 10],
    ),
    VisualPropertyName.NodeBackgroundColor,
    { value: 0, vpValue: minColor, inclusive: true },
    { value: 10, vpValue: '#0000FF', inclusive: true },
    [
      { value: 0, vpValue: '#000000', inclusive: true },
      { value: 10, vpValue: '#0000FF', inclusive: true },
    ],
    '#FFFFFF',
    '#FFFFFF',
  )

describe('styleFingerprint', () => {
  it('is equal for separately built identical styles', () => {
    expect(styleFingerprint(createVisualStyle())).toBe(
      styleFingerprint(createVisualStyle()),
    )
  })

  it('ignores bypasses', () => {
    const plain = createVisualStyle()
    const bypassed = VisualStyleImpl.setBypass(
      createVisualStyle(),
      VisualPropertyName.NodeBackgroundColor,
      ['1', '2'],
      '#FF0000',
    )
    expect(styleFingerprint(bypassed)).toBe(styleFingerprint(plain))
  })

  // #1155: also for one style object, whose fingerprints are cached
  it('differs for each dependency, and is the default without them', () => {
    const style = createVisualStyle()
    const plain = styleFingerprint(style)
    const prints = STYLE_DEPENDENCY_NAMES.map((name) =>
      styleFingerprint(style, {
        dependencies: {
          ...DEFAULT_STYLE_DEPENDENCIES,
          [name]: !DEFAULT_STYLE_DEPENDENCIES[name],
        },
      }),
    )
    expect(new Set([plain, ...prints]).size).toBe(4)
    expect(
      styleFingerprint(style, { dependencies: DEFAULT_STYLE_DEPENDENCIES }),
    ).toBe(plain)
  })

  it('differs when a default value differs', () => {
    const edited = VisualStyleImpl.setDefault(
      createVisualStyle(),
      VisualPropertyName.NodeBackgroundColor,
      '#123456',
    )
    expect(styleFingerprint(edited)).not.toBe(
      styleFingerprint(createVisualStyle()),
    )
  })

  it('differs when only a discrete mapping differs', () => {
    const withMapping = (value: string) =>
      VisualStyleImpl.setDiscreteMappingValue(
        VisualStyleImpl.createDiscreteMapping(
          createVisualStyle(),
          VisualPropertyName.NodeBackgroundColor,
          'type',
          ValueTypeName.String,
        ),
        VisualPropertyName.NodeBackgroundColor,
        ['protein'],
        value,
      )
    expect(styleFingerprint(withMapping('#111111'))).not.toBe(
      styleFingerprint(withMapping('#222222')),
    )
  })

  it('does not depend on the order of discrete mapping entries', () => {
    const base = VisualStyleImpl.createDiscreteMapping(
      createVisualStyle(),
      VisualPropertyName.NodeBackgroundColor,
      'type',
      ValueTypeName.String,
    )
    const ab = VisualStyleImpl.setDiscreteMappingValue(
      VisualStyleImpl.setDiscreteMappingValue(
        base,
        VisualPropertyName.NodeBackgroundColor,
        ['a'],
        '#111111',
      ),
      VisualPropertyName.NodeBackgroundColor,
      ['b'],
      '#222222',
    )
    const ba = VisualStyleImpl.setDiscreteMappingValue(
      VisualStyleImpl.setDiscreteMappingValue(
        base,
        VisualPropertyName.NodeBackgroundColor,
        ['b'],
        '#222222',
      ),
      VisualPropertyName.NodeBackgroundColor,
      ['a'],
      '#111111',
    )
    expect(styleFingerprint(ab)).toBe(styleFingerprint(ba))
  })

  // A mapping's own fallback is what unmatched values render with, and it is
  // not in the CX2 aspect. Changing the property default after creating the
  // mapping leaves the fallback behind (review on #1061).
  it('tells mappings with different fallbacks apart', () => {
    const mapped = (vs: ReturnType<typeof createVisualStyle>) =>
      VisualStyleImpl.createDiscreteMapping(
        vs,
        VisualPropertyName.NodeBackgroundColor,
        'type',
        ValueTypeName.String,
      )
    const black = VisualStyleImpl.setDefault(
      createVisualStyle(),
      VisualPropertyName.NodeBackgroundColor,
      '#000000',
    )
    // Mapping created on black, default then set to red: unmatched = black.
    const blackFallback = VisualStyleImpl.setDefault(
      mapped(black),
      VisualPropertyName.NodeBackgroundColor,
      '#FF0000',
    )
    // Mapping created on red: unmatched = red.
    const redFallback = mapped(
      VisualStyleImpl.setDefault(
        createVisualStyle(),
        VisualPropertyName.NodeBackgroundColor,
        '#FF0000',
      ),
    )
    expect(styleFingerprint(blackFallback)).not.toBe(
      styleFingerprint(redFallback),
    )
  })

  // `visualStyleProblem` accepts a chart mapping without a fallback or with a
  // control point lacking `vpValue`. Fingerprinting it must not throw: every
  // CX2 import fingerprints the registry styles to find a merge target.
  it('fingerprints a chart mapping with an undefined fallback', () => {
    const base = VisualStyleImpl.createDiscreteMapping(
      createVisualStyle(),
      VisualPropertyName.NodeImageChart1,
      'type',
      ValueTypeName.String,
    )
    const vp = base[VisualPropertyName.NodeImageChart1]
    const style = {
      ...base,
      [VisualPropertyName.NodeImageChart1]: {
        ...vp,
        mapping: { ...vp.mapping!, defaultValue: undefined as any },
      },
    }
    expect(() => styleFingerprint(style)).not.toThrow()
  })

  it('fingerprints a continuous chart point without a vpValue', () => {
    const base = createVisualStyle()
    const vp = base[VisualPropertyName.NodeImageChart1]
    const point = { value: 0, inclusive: true } as any
    const style = {
      ...base,
      [VisualPropertyName.NodeImageChart1]: {
        ...vp,
        mapping: {
          type: 'continuous',
          attribute: 'score',
          attributeType: ValueTypeName.Double,
          visualPropertyType: vp.type,
          defaultValue: vp.defaultValue,
          min: point,
          max: { value: 10, inclusive: true } as any,
          controlPoints: [point],
          ltMinVpValue: undefined,
          gtMaxVpValue: undefined,
        } as any,
      },
    }
    expect(() => styleFingerprint(style)).not.toThrow()
  })

  // For a chart that exists only as a bypass, the style's size and position
  // defaults are what the network's CX2 export writes with it, and the builder
  // omits them once bypasses are stripped (review on #1061).
  it('compares chart size and position for slots filled by bypasses', () => {
    const chart = {
      type: 'image',
      name: 'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
      properties: { url: 'https://example.org/a.png' },
    }
    const sized = (size: number) =>
      VisualStyleImpl.setBypass(
        VisualStyleImpl.setDefault(
          createVisualStyle(),
          VisualPropertyName.NodeImageChartSize1,
          size,
        ),
        VisualPropertyName.NodeImageChart1,
        ['n1'],
        chart as any,
      )
    const slots = bypassedChartSlots(splitBypasses(sized(30)).bypasses)
    expect(slots).toEqual([1])
    expect(styleFingerprint(sized(30), { bypassedChartSlots: slots })).not.toBe(
      styleFingerprint(sized(80), { bypassedChartSlots: slots }),
    )
    // The builder writes a non-default Size even for a slot with no chart, so
    // the CX2 export of the two styles differs without the bypass too.
    expect(styleFingerprint(sized(30))).not.toBe(styleFingerprint(sized(80)))
  })

  // Both continuous mappers anchor on min.vpValue / max.vpValue, which the
  // CX2 aspect does not write (review on #1061).
  it('tells continuous mappings with different boundary values apart', () => {
    expect(styleFingerprint(continuousStyle('#FF0000'))).not.toBe(
      styleFingerprint(continuousStyle('#00FF00')),
    )
    expect(styleFingerprint(continuousStyle('#FF0000'))).toBe(
      styleFingerprint(continuousStyle('#FF0000')),
    )
  })

  // The aspect writes only intervals between adjacent control points, so a
  // lone control point vanishes from it; both mappers still use it.
  it('tells a mapping with a lone control point from one without', () => {
    const withPoint = VisualStyleImpl.setContinuousMappingValues(
      continuousStyle('#FF0000'),
      VisualPropertyName.NodeBackgroundColor,
      { value: 0, vpValue: '#FF0000', inclusive: true },
      { value: 10, vpValue: '#0000FF', inclusive: true },
      [{ value: 5, vpValue: '#FF00FF' }],
      '#FFFFFF',
      '#FFFFFF',
    )
    const withoutPoint = VisualStyleImpl.setContinuousMappingValues(
      continuousStyle('#FF0000'),
      VisualPropertyName.NodeBackgroundColor,
      { value: 0, vpValue: '#FF0000', inclusive: true },
      { value: 10, vpValue: '#0000FF', inclusive: true },
      [],
      '#FFFFFF',
      '#FFFFFF',
    )
    expect(styleFingerprint(withPoint)).not.toBe(styleFingerprint(withoutPoint))
  })

  // An edit writes inclusive: false on control points, an import drops the
  // flag and the next export writes true; no mapper reads it.
  it('ignores the inclusive flags of interior control points', () => {
    const points = (inclusive: boolean) =>
      VisualStyleImpl.setContinuousMappingValues(
        continuousStyle('#FF0000'),
        VisualPropertyName.NodeBackgroundColor,
        { value: 0, vpValue: '#FF0000', inclusive: true },
        { value: 10, vpValue: '#0000FF', inclusive: true },
        [
          { value: 0, vpValue: '#FF0000', inclusive },
          { value: 5, vpValue: '#FF00FF', inclusive },
          { value: 10, vpValue: '#0000FF', inclusive },
        ],
        '#FFFFFF',
        '#FFFFFF',
      )
    expect(styleFingerprint(points(false))).toBe(styleFingerprint(points(true)))
  })

  // vpToCX rounds chart sizes to one decimal for Cytoscape Desktop; equality
  // must not.
  it('compares chart sizes exactly for slots the style fills', () => {
    const chart: any = {
      type: 'image',
      name: 'org.cytoscape.ding.customgraphics.bitmap.URLImageCustomGraphics',
      properties: { url: 'https://example.org/a.png' },
    }
    const sized = (size: number) =>
      VisualStyleImpl.setDefault(
        VisualStyleImpl.setDefault(
          createVisualStyle(),
          VisualPropertyName.NodeImageChart1,
          chart,
        ),
        VisualPropertyName.NodeImageChartSize1,
        size,
      )
    expect(styleFingerprint(sized(30.01))).not.toBe(
      styleFingerprint(sized(30.04)),
    )
    expect(styleFingerprint(sized(30.01))).toBe(styleFingerprint(sized(30.01)))
  })

  it('tells every built-in preset apart', () => {
    const prints = PRESET_VISUAL_STYLES.map((p) =>
      styleFingerprint(p.visualStyle),
    )
    expect(new Set(prints).size).toBe(prints.length)
  })

  it('finds fixtures with a style to round-trip', () => {
    expect(fixturesWithStyle.length).toBeGreaterThan(3)
  })

  // A style that went CW → NDEx → CW must still match its original, or
  // reopening a network creates the duplicates #1060 removes.
  it.each(fixturesWithStyle)('survives a CX2 round trip: %s', (file) => {
    const cx = JSON.parse(readFileSync(path.join(VALID_DIR, file), 'utf8'))
    const imported = createCyNetworkFromCx2('round-trip', cx)
    const exported = exportCyNetworkToCx2(imported)
    const reimported = createCyNetworkFromCx2('round-trip', exported)
    const options = {
      bypassedChartSlots: bypassedChartSlots(
        splitBypasses(imported.visualStyle).bypasses,
      ),
    }
    expect(styleFingerprint(reimported.visualStyle, options)).toBe(
      styleFingerprint(imported.visualStyle, options),
    )
  })
})
