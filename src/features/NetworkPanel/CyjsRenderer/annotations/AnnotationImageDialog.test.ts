/**
 * Image URLs the dialog accepts, and the `URL` token they become. `=` and
 * `|` are percent-encoded so the token survives a CX2 export and import:
 * `serializeAnnotations` writes the `__Annotations` strings CX2 holds.
 */
import { describe, expect, it } from 'vitest'

import {
  addAnnotation,
  getAnnotation,
  imageUrlFromToken,
  imageUrlToken,
  newAnnotationInput,
  readAnnotations,
  serializeAnnotations,
} from '../../../../models/AnnotationModel'
import { imageUrlProblem } from './AnnotationImageDialog'

const QUERY = 'https://example.org/thumb.png?w=200&h=100'
const PADDED = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAY='
const CHARSET =
  "data:image/svg+xml;charset=utf-8,<svg xmlns='http://www.w3.org/2000/svg'/>"

describe('imageUrlProblem', () => {
  it.each([QUERY, PADDED, CHARSET, 'https://example.org/a|b.png'])(
    'accepts %s',
    (url) => {
      expect(imageUrlProblem(url)).toBeUndefined()
    },
  )

  it('says why a URL with another scheme is refused', () => {
    expect(imageUrlProblem('ftp://example.org/a.png')).toMatch(/ftp:/)
    expect(imageUrlProblem('file:///tmp/a.png')).toMatch(/file:/)
  })

  it('says why a data: URL without data is refused', () => {
    expect(imageUrlProblem('data:image/png;base64')).toMatch(/comma/)
  })

  it('refuses an empty URL', () => {
    expect(imageUrlProblem('   ')).toBe('Enter the URL of an image.')
  })
})

describe('Image annotation URL token', () => {
  it.each([
    [QUERY, 'https://example.org/thumb.png?w%3D200&h%3D100'],
    [PADDED, PADDED.replace(/=$/, '%3D')],
    [CHARSET, CHARSET.replace(/=/g, '%3D')],
    ['https://example.org/a|b.png', 'https://example.org/a%7Cb.png'],
  ])('stores %s as a token that round-trips', (url, token) => {
    const result = addAnnotation(
      [],
      newAnnotationInput([], {
        type: 'Image',
        x: 0,
        y: 0,
        url,
        width: 10,
        height: 10,
      }),
    )
    expect(result.diagnostics).toEqual([])
    expect(result.ok).toBe(true)
    const added = getAnnotation(result.annotations, result.value as string)
    expect(added?.fields['URL']).toBe(token)

    const reread = readAnnotations(serializeAnnotations(result.annotations))
    expect(reread.diagnostics).toEqual([])
    expect(reread.annotations[0].fields['URL']).toBe(token)
    // The painter requests the URL as typed, not the token.
    expect(
      imageUrlFromToken(reread.annotations[0].fields['URL'] as string),
    ).toBe(url)
  })

  it.each([
    'https://example.org/a.png?q=a%3Db',
    'https://example.org/a.png?q=%253D|%7C%25',
    'https://example.org/a%25.png',
  ])('restores %s exactly after the round trip', (url) => {
    expect(imageUrlFromToken(imageUrlToken(url))).toBe(url)
  })

  it('leaves a Desktop URL without %3D or %7C unchanged', () => {
    const url = 'https://example.org/my%20logo.png'
    expect(imageUrlFromToken(url)).toBe(url)
    expect(imageUrlToken(url)).toBe(url)
  })
})
