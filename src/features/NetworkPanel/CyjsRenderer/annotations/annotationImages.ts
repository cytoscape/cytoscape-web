// Image annotation sources, loaded once per URL and shared by every renderer.
//
// Only `http(s)` and `data:` URLs load (annotation design decision 5). Every
// image in the NDEx sample corpus is a `file:` URL from its author's disk,
// which no browser can read; the painter draws a placeholder for those.
//
// The image is requested without `crossOrigin`, so a server without CORS
// headers still shows it. It does taint the annotation canvas, which matters
// only to a pixel read-back of that canvas.

export type ImageEntry =
  | { readonly state: 'loading' }
  | { readonly state: 'loaded'; readonly image: HTMLImageElement }
  | { readonly state: 'failed' }

interface CacheEntry {
  entry: ImageEntry
  waiters: Set<() => void>
}

const cache = new Map<string, CacheEntry>()

/** Whether the painter tries to load `url` at all. */
export const isDrawableUrl = (url: string): boolean =>
  /^(https?:|data:)/i.test(url.trim())

const readable = new WeakMap<HTMLImageElement, boolean>()

/**
 * Whether a canvas that draws `image` can still be read back. An image from a
 * server without CORS headers taints the canvas, and the export's
 * `toDataURL()` then throws. Without a DOM canvas (tests), every image passes.
 */
export const isReadableImage = (image: HTMLImageElement): boolean => {
  const known = readable.get(image)
  if (known !== undefined) {
    return known
  }
  let result = true
  try {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const ctx = canvas.getContext('2d')
    if (ctx !== null) {
      ctx.drawImage(image, 0, 0, 1, 1)
      ctx.getImageData(0, 0, 1, 1)
    }
  } catch {
    result = false
  }
  readable.set(image, result)
  return result
}

/**
 * The state of `url`'s image. The first request starts the load; `onSettled`
 * runs once when a load still in flight finishes or fails.
 */
export const requestImage = (
  url: string,
  onSettled?: () => void,
): ImageEntry => {
  let cached = cache.get(url)
  if (cached === undefined) {
    const image = new Image()
    const created: CacheEntry = {
      entry: { state: 'loading' },
      waiters: new Set(),
    }
    const settle = (entry: ImageEntry): void => {
      created.entry = entry
      const waiters = [...created.waiters]
      created.waiters.clear()
      waiters.forEach((waiter) => waiter())
    }
    image.onload = () => settle({ state: 'loaded', image })
    image.onerror = () => settle({ state: 'failed' })
    cache.set(url, created)
    cached = created
    image.src = url
  }
  if (cached.entry.state === 'loading' && onSettled !== undefined) {
    cached.waiters.add(onSettled)
  }
  return cached.entry
}
