// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { IMPORTED_STYLE_NAME } from '../VisualStyleSet'
import { importedStyleName } from './importedStyleName'

describe('importedStyleName', () => {
  it('names the style after the network', () => {
    expect(importedStyleName('Yeast Perturbation')).toBe(
      'Yeast Perturbation Style',
    )
  })

  it('cuts a long network name at a word, keeping the suffix', () => {
    expect(
      importedStyleName(
        'WP1984 - Integrated breast cancer pathway - Homo sapiens',
      ),
    ).toBe('WP1984 - Integrated breast cancer… Style')
  })

  it('keeps a word that ends exactly at the limit', () => {
    const word = 'a'.repeat(35)
    expect(importedStyleName(word)).toBe(`${word} Style`)
    expect(importedStyleName(`${word} more`)).toBe(`${word}… Style`)
  })

  it('leaves no dangling separator before the ellipsis', () => {
    expect(
      importedStyleName('Integrated breast cancer map - Homologous genes'),
    ).toBe('Integrated breast cancer map… Style')
  })

  it('cuts inside a word when there is no useful word boundary', () => {
    expect(importedStyleName('x'.repeat(100))).toBe(`${'x'.repeat(35)}… Style`)
    expect(importedStyleName(`a ${'x'.repeat(100)}`)).toBe(
      `a ${'x'.repeat(33)}… Style`,
    )
  })

  it('does not split a surrogate pair', () => {
    expect(importedStyleName('🧬'.repeat(50))).toBe(`${'🧬'.repeat(35)}… Style`)
  })

  it('does not repeat "Style"', () => {
    expect(importedStyleName('Galaxy Style')).toBe('Galaxy Style')
    expect(importedStyleName('Lifestyle')).toBe('Lifestyle Style')
  })

  it('removes control characters and extra blanks', () => {
    expect(importedStyleName(' My\u0000\n  network ')).toBe('My network Style')
  })

  it.each<{ name: unknown }>([
    { name: undefined },
    { name: null },
    { name: '' },
    { name: '  \n' },
    { name: 42 },
    { name: ['a'] },
    { name: { toString: null } },
  ])('falls back to a generic name for %j', ({ name }) => {
    expect(importedStyleName(name)).toBe(IMPORTED_STYLE_NAME)
  })
})
