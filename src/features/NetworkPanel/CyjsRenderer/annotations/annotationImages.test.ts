import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { exportableImage, requestImage } from './annotationImages'

/** An `Image` stand-in whose load the test settles by hand. */
class FakeImage {
  static created: FakeImage[] = []
  crossOrigin: string | null = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  src = ''
  constructor() {
    FakeImage.created.push(this)
  }
}

/** Images that taint a canvas: a `no-cors` response from another origin. */
const tainting = new Set<unknown>()

const created = (url: string): FakeImage[] =>
  FakeImage.created.filter((image) => image.src === url)

/** Loads `url` for display; `taints` marks the response opaque. */
const loadDisplay = (url: string, taints: boolean): FakeImage => {
  requestImage(url)
  const [display] = created(url)
  if (taints) {
    tainting.add(display)
  }
  display.onload!()
  return display
}

describe('exportableImage', () => {
  beforeEach(() => {
    FakeImage.created = []
    tainting.clear()
    vi.stubGlobal('Image', FakeImage)
    const createElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation(
      (tag: string, options?: ElementCreationOptions) => {
        if (tag !== 'canvas') {
          return createElement(tag, options)
        }
        let drawn: unknown
        return {
          getContext: () => ({
            drawImage: (image: unknown) => {
              drawn = image
            },
            getImageData: () => {
              if (tainting.has(drawn)) {
                throw new DOMException('tainted', 'SecurityError')
              }
            },
          }),
        } as unknown as HTMLElement
      },
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('uses the CORS copy of an image from a server that sends CORS headers', () => {
    const url = 'https://cors.example.org/a.png'
    const display = loadDisplay(url, true)
    expect(display.crossOrigin).toBeNull()

    const copies = created(url).filter((image) => image !== display)
    expect(copies).toHaveLength(1)
    expect(copies[0].crossOrigin).toBe('anonymous')
    copies[0].onload!()

    expect(requestImage(url)).toEqual({ state: 'loaded', image: display })
    expect(exportableImage(display as unknown as HTMLImageElement)).toBe(
      copies[0],
    )
  })

  it('keeps the display image of a server without CORS and exports none', () => {
    const url = 'https://plain.example.org/a.png'
    const display = loadDisplay(url, true)
    const [copy] = created(url).filter((image) => image !== display)
    copy.onerror!()

    expect(requestImage(url)).toEqual({ state: 'loaded', image: display })
    expect(
      exportableImage(display as unknown as HTMLImageElement),
    ).toBeUndefined()
  })

  it('exports none while the CORS copy is still loading', () => {
    const display = loadDisplay('https://slow.example.org/a.png', true)
    expect(
      exportableImage(display as unknown as HTMLImageElement),
    ).toBeUndefined()
  })

  it('exports a readable image itself and loads no copy', () => {
    const url = 'https://same.example.org/a.png'
    const display = loadDisplay(url, false)
    expect(created(url)).toHaveLength(1)
    expect(exportableImage(display as unknown as HTMLImageElement)).toBe(
      display,
    )
  })
})
