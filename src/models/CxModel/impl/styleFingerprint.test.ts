// @vitest-environment node
import { readdirSync, readFileSync } from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'

import { createVisualStyle } from '../../VisualStyleModel/impl/visualStyleFnImpl'
import * as VisualStyleImpl from '../../VisualStyleModel/impl/visualStyleImpl'
import { PRESET_VISUAL_STYLES } from '../../VisualStyleModel/impl/presetVisualStyles'
import { VisualPropertyName } from '../../VisualStyleModel/VisualPropertyName'
import { ValueTypeName } from '../../TableModel'
import { createCyNetworkFromCx2 } from './converter'
import { exportCyNetworkToCx2 } from './exporter'
import { styleFingerprint } from './styleFingerprint'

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
    expect(styleFingerprint(reimported.visualStyle)).toBe(
      styleFingerprint(imported.visualStyle),
    )
  })
})
