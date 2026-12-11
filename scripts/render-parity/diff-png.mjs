#!/usr/bin/env node
/**
 * Aligned image diff for render parity: compares two PNG renders of the same
 * network (Cytoscape Desktop vs Cytoscape Web, or Web vs Web) and reports how
 * far apart they look.
 *
 * Pipeline, per docs in scripts/render-parity/README.md:
 *   1. Composite each image onto its declared background color.
 *   2. Trim to the ink bounding box plus a fixed padding.
 *   3. Scale both to the same longest side and letterbox them onto one canvas.
 *   4. Search (dx, dy) shifts of B within ±maxShift px for the lowest L1 error.
 *   5. Compute SSIM, an anti-aliasing tolerant pixel diff ratio, ink IoU, the
 *      ink aspect-ratio delta, and per-ROI scores.
 *   6. Render a side-by-side PNG and a diff heatmap PNG.
 *
 * Zero dependencies: the PNG codec uses node:zlib only.
 *
 * Usage:
 *   node scripts/render-parity/diff-png.mjs <a.png> <b.png> [options]
 * Options:
 *   --bg <color>          background of both images (default white)
 *   --bg-a / --bg-b       background of one image, overriding --bg
 *   --pad <px>            padding around the ink box (default 8)
 *   --max-shift <px>      alignment search radius (default 4)
 *   --max-size <px>       longest side of the normalized canvas (default 1024)
 *   --threshold <0-255>   channel delta that counts as a diff (default 32)
 *   --ink-threshold <n>   channel delta from bg that counts as ink (default 24)
 *   --rois <file.json>    regions: [{ name, x, y, width, height }] as
 *                         fractions (0-1) of the normalized canvas
 *   --out <dir>           write summary.json, side-by-side.png and diff.png
 * The summary JSON always goes to stdout.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { crc32, deflateSync, inflateSync } from 'node:zlib'

// --- PNG codec ---------------------------------------------------------------

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Samples per pixel for each PNG color type. */
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

const paeth = (a, b, c) => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}

/**
 * Decodes a non-interlaced PNG of any color type and bit depth into 8-bit
 * RGBA: `{ width, height, data }` with `data` a Uint8ClampedArray.
 */
export function decodePng(input) {
  const buf = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIGNATURE)) {
    throw new Error('not a PNG file')
  }
  let offset = 8
  let header
  let palette
  let transparency
  const idat = []
  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset)
    const type = buf.toString('latin1', offset + 4, offset + 8)
    const data = buf.subarray(offset + 8, offset + 8 + length)
    offset += 12 + length
    if (type === 'IHDR') {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        interlace: data[12],
      }
    } else if (type === 'PLTE') {
      palette = data
    } else if (type === 'tRNS') {
      transparency = data
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
  }
  if (header === undefined) throw new Error('PNG has no IHDR chunk')
  const { width, height, bitDepth, colorType, interlace } = header
  const channels = CHANNELS[colorType]
  if (channels === undefined) {
    throw new Error(`unsupported PNG color type ${colorType}`)
  }
  if (interlace !== 0) throw new Error('interlaced PNGs are not supported')
  if (colorType === 3 && palette === undefined) {
    throw new Error('indexed PNG has no PLTE chunk')
  }

  const raw = inflateSync(Buffer.concat(idat))
  const bitsPerPixel = channels * bitDepth
  const stride = Math.ceil((width * bitsPerPixel) / 8)
  const bpp = Math.max(1, bitsPerPixel >> 3)
  if (raw.length < (stride + 1) * height) {
    throw new Error('PNG image data is truncated')
  }

  const pixels = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const src = y * (stride + 1) + 1
    const row = y * stride
    const prev = row - stride
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? pixels[row + i - bpp] : 0
      const b = y > 0 ? pixels[prev + i] : 0
      const c = y > 0 && i >= bpp ? pixels[prev + i - bpp] : 0
      let predictor
      switch (filter) {
        case 0:
          predictor = 0
          break
        case 1:
          predictor = a
          break
        case 2:
          predictor = b
          break
        case 3:
          predictor = (a + b) >> 1
          break
        case 4:
          predictor = paeth(a, b, c)
          break
        default:
          throw new Error(`invalid PNG filter type ${filter}`)
      }
      pixels[row + i] = (raw[src + i] + predictor) & 0xff
    }
  }

  const max = (1 << bitDepth) - 1
  const sample = (row, index) => {
    if (bitDepth === 8) return pixels[row + index]
    if (bitDepth === 16) return pixels.readUInt16BE(row + index * 2)
    const bit = index * bitDepth
    return (pixels[row + (bit >> 3)] >> (8 - bitDepth - (bit & 7))) & max
  }
  const to8 = (v) =>
    bitDepth === 16 ? v >> 8 : bitDepth === 8 ? v : Math.round((v * 255) / max)
  const key =
    transparency === undefined || colorType === 3
      ? undefined
      : colorType === 0
        ? [transparency.readUInt16BE(0)]
        : colorType === 2
          ? [0, 2, 4].map((o) => transparency.readUInt16BE(o))
          : undefined

  const out = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    const row = y * stride
    for (let x = 0; x < width; x++) {
      const base = x * channels
      const o = (y * width + x) * 4
      if (colorType === 3) {
        const index = sample(row, base)
        out[o] = palette[index * 3]
        out[o + 1] = palette[index * 3 + 1]
        out[o + 2] = palette[index * 3 + 2]
        out[o + 3] =
          transparency !== undefined && index < transparency.length
            ? transparency[index]
            : 255
      } else if (colorType === 0 || colorType === 4) {
        const g = sample(row, base)
        out[o] = out[o + 1] = out[o + 2] = to8(g)
        out[o + 3] =
          colorType === 4
            ? to8(sample(row, base + 1))
            : key !== undefined && g === key[0]
              ? 0
              : 255
      } else {
        const r = sample(row, base)
        const g = sample(row, base + 1)
        const b = sample(row, base + 2)
        out[o] = to8(r)
        out[o + 1] = to8(g)
        out[o + 2] = to8(b)
        out[o + 3] =
          colorType === 6
            ? to8(sample(row, base + 3))
            : key !== undefined && r === key[0] && g === key[1] && b === key[2]
              ? 0
              : 255
      }
    }
  }
  return { width, height, data: out }
}

const chunk = (type, data) => {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const typeAndData = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(typeAndData))
  return Buffer.concat([length, typeAndData, crc])
}

/** Encodes `{ width, height, data }` (8-bit RGBA) as a PNG. */
export function encodePng({ width, height, data }) {
  const rowBytes = width * 4
  const raw = Buffer.alloc((rowBytes + 1) * height)
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  for (let y = 0; y < height; y++) {
    bytes.copy(raw, y * (rowBytes + 1) + 1, y * rowBytes, (y + 1) * rowBytes)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// --- Image helpers -----------------------------------------------------------

/** A `width` x `height` image filled with one RGBA color. */
export function createImage(width, height, [r, g, b, a = 255]) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r
    data[i + 1] = g
    data[i + 2] = b
    data[i + 3] = a
  }
  return { width, height, data }
}

const NAMED_COLORS = { white: [255, 255, 255], black: [0, 0, 0] }

/** `[r, g, b]` from '#rgb', '#rrggbb', 'rgb(r, g, b)', 'white' or 'black'. */
export function parseColor(text) {
  if (Array.isArray(text)) return text.slice(0, 3)
  const s = String(text).trim().toLowerCase()
  if (NAMED_COLORS[s] !== undefined) return [...NAMED_COLORS[s]]
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s)
  if (hex !== null) {
    const digits =
      hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1]
    return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16))
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(s)
  if (rgb !== null) return [1, 2, 3].map((i) => Math.min(255, Number(rgb[i])))
  throw new Error(`unrecognized color: ${text}`)
}

const toHex = (rgb) =>
  `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`

/** Paints the image over an opaque background: every pixel ends opaque. */
export function composite(img, bg) {
  const data = new Uint8ClampedArray(img.data.length)
  for (let i = 0; i < data.length; i += 4) {
    const a = img.data[i + 3]
    for (let k = 0; k < 3; k++) {
      data[i + k] = (img.data[i + k] * a + bg[k] * (255 - a)) / 255
    }
    data[i + 3] = 255
  }
  return { width: img.width, height: img.height, data }
}

const channelDelta = (a, i, b, j) =>
  Math.max(
    Math.abs(a[i] - b[j]),
    Math.abs(a[i + 1] - b[j + 1]),
    Math.abs(a[i + 2] - b[j + 2]),
  )

const isInk = (data, i, bg, threshold) =>
  Math.abs(data[i] - bg[0]) > threshold ||
  Math.abs(data[i + 1] - bg[1]) > threshold ||
  Math.abs(data[i + 2] - bg[2]) > threshold

/** Tight box around the pixels that differ from bg, or null when none do. */
export function inkBox(img, bg, threshold) {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (isInk(img.data, (y * img.width + x) * 4, bg, threshold)) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  if (x1 < 0) return null
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }
}

/** Copies `box` out of the image. */
function crop(img, box) {
  const data = new Uint8ClampedArray(box.width * box.height * 4)
  for (let y = 0; y < box.height; y++) {
    const from = ((box.y + y) * img.width + box.x) * 4
    data.set(img.data.subarray(from, from + box.width * 4), y * box.width * 4)
  }
  return { width: box.width, height: box.height, data }
}

/** Bilinear resample with pixel-center alignment. */
export function resize(img, width, height) {
  if (width === img.width && height === img.height) {
    return { width, height, data: new Uint8ClampedArray(img.data) }
  }
  const data = new Uint8ClampedArray(width * height * 4)
  const sx = img.width / width
  const sy = img.height / height
  for (let y = 0; y < height; y++) {
    const fy = Math.min(Math.max((y + 0.5) * sy - 0.5, 0), img.height - 1)
    const y0 = Math.floor(fy)
    const y1 = Math.min(y0 + 1, img.height - 1)
    const ty = fy - y0
    for (let x = 0; x < width; x++) {
      const fx = Math.min(Math.max((x + 0.5) * sx - 0.5, 0), img.width - 1)
      const x0 = Math.floor(fx)
      const x1 = Math.min(x0 + 1, img.width - 1)
      const tx = fx - x0
      const i00 = (y0 * img.width + x0) * 4
      const i01 = (y0 * img.width + x1) * 4
      const i10 = (y1 * img.width + x0) * 4
      const i11 = (y1 * img.width + x1) * 4
      const o = (y * width + x) * 4
      for (let k = 0; k < 4; k++) {
        const top = img.data[i00 + k] * (1 - tx) + img.data[i01 + k] * tx
        const bottom = img.data[i10 + k] * (1 - tx) + img.data[i11 + k] * tx
        data[o + k] = top * (1 - ty) + bottom * ty
      }
    }
  }
  return { width, height, data }
}

/** Centers the image on a `width` x `height` bg canvas. */
function letterbox(img, width, height, bg) {
  const out = createImage(width, height, bg)
  const ox = Math.floor((width - img.width) / 2)
  const oy = Math.floor((height - img.height) / 2)
  for (let y = 0; y < img.height; y++) {
    out.data.set(
      img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4),
      ((y + oy) * width + ox) * 4,
    )
  }
  return out
}

/** Moves the image by (dx, dy), filling the uncovered edge with bg. */
function shiftImage(img, dx, dy, bg) {
  const out = createImage(img.width, img.height, bg)
  for (let y = 0; y < img.height; y++) {
    const sy = y - dy
    if (sy < 0 || sy >= img.height) continue
    for (let x = 0; x < img.width; x++) {
      const sx = x - dx
      if (sx < 0 || sx >= img.width) continue
      const i = (sy * img.width + sx) * 4
      out.data.set(img.data.subarray(i, i + 4), (y * img.width + x) * 4)
    }
  }
  return out
}

const luminance = (img) => {
  const lum = new Float32Array(img.width * img.height)
  for (let p = 0, i = 0; p < lum.length; p++, i += 4) {
    lum[p] =
      0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2]
  }
  return lum
}

/**
 * The (dx, dy) within ±radius that moves B onto A with the least mean
 * absolute luminance error. Ties go to the smaller shift.
 */
function findShift(lumA, lumB, width, height, radius, bgLumB) {
  let best = { dx: 0, dy: 0, cost: Infinity }
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      let cost = 0
      for (let y = 0; y < height; y++) {
        const sy = y - dy
        const inRow = sy >= 0 && sy < height
        for (let x = 0; x < width; x++) {
          const sx = x - dx
          const b =
            inRow && sx >= 0 && sx < width ? lumB[sy * width + sx] : bgLumB
          cost += Math.abs(lumA[y * width + x] - b)
        }
      }
      const tie =
        Math.abs(cost - best.cost) < 1e-6 &&
        Math.abs(dx) + Math.abs(dy) < Math.abs(best.dx) + Math.abs(best.dy)
      if (cost < best.cost - 1e-6 || tie) best = { dx, dy, cost }
    }
  }
  return { dx: best.dx, dy: best.dy, meanError: best.cost / (width * height) }
}

const windowStarts = (start, length, size, step) => {
  const starts = []
  for (let s = start; s + size <= start + length; s += step) starts.push(s)
  const last = start + length - size
  if (starts.at(-1) !== last) starts.push(last)
  return starts
}

/** Mean SSIM over 8x8 luminance windows (stride 4) inside `rect`. */
function ssim(lumA, lumB, width, rect) {
  if (rect.width <= 0 || rect.height <= 0) return 1
  const C1 = (0.01 * 255) ** 2
  const C2 = (0.03 * 255) ** 2
  const winW = Math.min(8, rect.width)
  const winH = Math.min(8, rect.height)
  const n = winW * winH
  let total = 0
  let count = 0
  for (const y0 of windowStarts(rect.y, rect.height, winH, 4)) {
    for (const x0 of windowStarts(rect.x, rect.width, winW, 4)) {
      let sa = 0
      let sb = 0
      let saa = 0
      let sbb = 0
      let sab = 0
      for (let y = y0; y < y0 + winH; y++) {
        for (let x = x0; x < x0 + winW; x++) {
          const a = lumA[y * width + x]
          const b = lumB[y * width + x]
          sa += a
          sb += b
          saa += a * a
          sbb += b * b
          sab += a * b
        }
      }
      const ma = sa / n
      const mb = sb / n
      const va = saa / n - ma * ma
      const vb = sbb / n - mb * mb
      const cov = sab / n - ma * mb
      total +=
        ((2 * ma * mb + C1) * (2 * cov + C2)) /
        ((ma * ma + mb * mb + C1) * (va + vb + C2))
      count++
    }
  }
  return total / count
}

/**
 * Whether a pixel of `src` could come from the 3x3 block of `other` moved or
 * blended by one pixel: each channel lies within the block's range, widened
 * by `threshold`. A flat block reduces this to a near match; an edge accepts
 * the blends anti-aliasing paints across it.
 */
const blendsNearby = (src, i, other, x, y, width, height, threshold) => {
  const lo = [255, 255, 255]
  const hi = [0, 0, 0]
  for (let oy = -1; oy <= 1; oy++) {
    const ny = y + oy
    if (ny < 0 || ny >= height) continue
    for (let ox = -1; ox <= 1; ox++) {
      const nx = x + ox
      if (nx < 0 || nx >= width) continue
      const j = (ny * width + nx) * 4
      for (let k = 0; k < 3; k++) {
        if (other[j + k] < lo[k]) lo[k] = other[j + k]
        if (other[j + k] > hi[k]) hi[k] = other[j + k]
      }
    }
  }
  for (let k = 0; k < 3; k++) {
    if (src[i + k] < lo[k] - threshold || src[i + k] > hi[k] + threshold) {
      return false
    }
  }
  return true
}

// Same pixels keep the Uint8Array default of 0.
const PIXEL_ANTIALIAS = 1
const PIXEL_DIFF = 2

/**
 * Classifies every pixel: same, anti-aliasing (differs, but each side's color
 * is a 1 px move or blend of the other side), or diff.
 */
function classifyPixels(a, b, threshold) {
  const { width, height } = a
  const kinds = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x
      const i = p * 4
      if (channelDelta(a.data, i, b.data, i) <= threshold) continue
      const halo =
        blendsNearby(a.data, i, b.data, x, y, width, height, threshold) &&
        blendsNearby(b.data, i, a.data, x, y, width, height, threshold)
      kinds[p] = halo ? PIXEL_ANTIALIAS : PIXEL_DIFF
    }
  }
  return kinds
}

const inkMask = (img, bg, threshold) => {
  const mask = new Uint8Array(img.width * img.height)
  for (let p = 0; p < mask.length; p++) {
    mask[p] = isInk(img.data, p * 4, bg, threshold) ? 1 : 0
  }
  return mask
}

/** Diff ratios and ink IoU over the pixels inside `rect`. */
function regionScores(kinds, maskA, maskB, width, rect) {
  let diff = 0
  let inter = 0
  let union = 0
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const p = y * width + x
      if (kinds[p] === PIXEL_DIFF) diff++
      if (maskA[p] || maskB[p]) union++
      if (maskA[p] && maskB[p]) inter++
    }
  }
  const total = rect.width * rect.height
  return {
    pixelDiffRatio: total > 0 ? diff / total : 0,
    inkDiffRatio: union > 0 ? Math.min(1, diff / union) : diff > 0 ? 1 : 0,
    inkIoU: union > 0 ? inter / union : 1,
  }
}

/** Side by side: A, a gap, then B, on A's background. */
function sideBySide(a, b, bg, gap = 8) {
  const out = createImage(
    a.width + gap + b.width,
    Math.max(a.height, b.height),
    bg,
  )
  for (const [img, ox] of [
    [a, 0],
    [b, a.width + gap],
  ]) {
    for (let y = 0; y < img.height; y++) {
      out.data.set(
        img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4),
        (y * out.width + ox) * 4,
      )
    }
  }
  return out
}

/** Red for diffs, amber for anti-aliasing, faded A everywhere else. */
function heatmap(a, lumA, kinds) {
  const out = createImage(a.width, a.height, [255, 255, 255])
  for (let p = 0; p < kinds.length; p++) {
    const o = p * 4
    if (kinds[p] === PIXEL_DIFF) {
      out.data.set([255, 0, 0], o)
    } else if (kinds[p] === PIXEL_ANTIALIAS) {
      out.data.set([255, 191, 0], o)
    } else {
      const v = 255 - (255 - lumA[p]) * 0.25
      out.data.set([v, v, v], o)
    }
  }
  return out
}

const round = (v) => Math.round(v * 1e4) / 1e4

const aspect = (box, img) =>
  box === null ? img.width / img.height : box.width / box.height

/**
 * Compares two decoded images. Returns `{ summary, sideBySide, heatmap }`;
 * the last two are RGBA images ready for `encodePng`.
 */
export function diffImages(imageA, imageB, options = {}) {
  const {
    background = 'white',
    pad = 8,
    maxShift = 4,
    maxSize = 1024,
    threshold = 32,
    inkThreshold = 24,
    rois = [],
  } = options
  const bgA = parseColor(options.backgroundA ?? background)
  const bgB = parseColor(options.backgroundB ?? background)

  const flatA = composite(imageA, bgA)
  const flatB = composite(imageB, bgB)
  const boxA = inkBox(flatA, bgA, inkThreshold)
  const boxB = inkBox(flatB, bgB, inkThreshold)
  const whole = (img) => ({ x: 0, y: 0, width: img.width, height: img.height })
  const trimA = crop(flatA, boxA ?? whole(flatA))
  const trimB = crop(flatB, boxB ?? whole(flatB))

  // Scale the ink, then pad: padding added before scaling would shrink with
  // a 2x render and leave its ink larger on the canvas.
  const longA = Math.max(trimA.width, trimA.height)
  const longB = Math.max(trimB.width, trimB.height)
  const target = Math.max(1, Math.min(longA, longB, maxSize - 2 * pad))
  const scaleA = target / longA
  const scaleB = target / longB
  const sizeOf = (img, s) => [
    Math.max(1, Math.round(img.width * s)),
    Math.max(1, Math.round(img.height * s)),
  ]
  const [wA, hA] = sizeOf(trimA, scaleA)
  const [wB, hB] = sizeOf(trimB, scaleB)
  const width = Math.max(wA, wB) + 2 * pad
  const height = Math.max(hA, hB) + 2 * pad
  const normA = letterbox(resize(trimA, wA, hA), width, height, bgA)
  const normB = letterbox(resize(trimB, wB, hB), width, height, bgB)

  const lumA = luminance(normA)
  const bgLumB = 0.299 * bgB[0] + 0.587 * bgB[1] + 0.114 * bgB[2]
  const shift = findShift(
    lumA,
    luminance(normB),
    width,
    height,
    maxShift,
    bgLumB,
  )
  const alignedB = shiftImage(normB, shift.dx, shift.dy, bgB)
  const lumB = luminance(alignedB)

  const kinds = classifyPixels(normA, alignedB, threshold)
  const maskA = inkMask(normA, bgA, inkThreshold)
  const maskB = inkMask(alignedB, bgB, inkThreshold)
  const full = { x: 0, y: 0, width, height }
  const scores = regionScores(kinds, maskA, maskB, width, full)

  const roiScores = rois.map((roi, index) => {
    const x0 = Math.max(0, Math.min(width, Math.round(roi.x * width)))
    const y0 = Math.max(0, Math.min(height, Math.round(roi.y * height)))
    const x1 = Math.max(
      x0,
      Math.min(width, Math.round((roi.x + roi.width) * width)),
    )
    const y1 = Math.max(
      y0,
      Math.min(height, Math.round((roi.y + roi.height) * height)),
    )
    const rect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
    const region = regionScores(kinds, maskA, maskB, width, rect)
    return {
      name: roi.name ?? `roi-${index}`,
      box: rect,
      ssim: round(ssim(lumA, lumB, width, rect)),
      pixelDiffRatio: round(region.pixelDiffRatio),
      inkDiffRatio: round(region.inkDiffRatio),
      inkIoU: round(region.inkIoU),
    }
  })
  const worstRoi = roiScores.reduce(
    (worst, roi) => (worst === null || roi.ssim < worst.ssim ? roi : worst),
    null,
  )

  const aspectA = aspect(boxA, flatA)
  const aspectB = aspect(boxB, flatB)
  const summary = {
    width,
    height,
    background: { a: toHex(bgA), b: toHex(bgB) },
    inkBox: { a: boxA, b: boxB },
    scale: { a: round(scaleA), b: round(scaleB) },
    shift: { dx: shift.dx, dy: shift.dy },
    meanAbsError: round(shift.meanError),
    ssim: round(ssim(lumA, lumB, width, full)),
    pixelDiffRatio: round(scores.pixelDiffRatio),
    inkDiffRatio: round(scores.inkDiffRatio),
    inkIoU: round(scores.inkIoU),
    inkAspectRatio: {
      a: round(aspectA),
      b: round(aspectB),
      delta: round(Math.abs(aspectA - aspectB) / Math.max(aspectA, aspectB)),
    },
    rois: roiScores,
    worstRoi: worstRoi?.name ?? null,
  }
  return {
    summary,
    sideBySide: sideBySide(normA, alignedB, bgA),
    heatmap: heatmap(normA, lumA, kinds),
  }
}

// --- CLI ---------------------------------------------------------------------

const USAGE =
  'usage: node scripts/render-parity/diff-png.mjs <a.png> <b.png> ' +
  '[--bg c] [--bg-a c] [--bg-b c] [--pad n] [--max-shift n] [--max-size n] ' +
  '[--threshold n] [--ink-threshold n] [--rois file.json] [--out dir]'

const toNumber = (name, value, fallback) => {
  if (value === undefined) return fallback
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`--${name} needs a non-negative number, got ${value}`)
  }
  return n
}

/** Runs the CLI; returns the process exit code. */
export function main(argv, { stdout = process.stdout } = {}) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      bg: { type: 'string' },
      'bg-a': { type: 'string' },
      'bg-b': { type: 'string' },
      pad: { type: 'string' },
      'max-shift': { type: 'string' },
      'max-size': { type: 'string' },
      threshold: { type: 'string' },
      'ink-threshold': { type: 'string' },
      rois: { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help || positionals.length !== 2) {
    stdout.write(`${USAGE}\n`)
    return values.help ? 0 : 2
  }
  let rois = []
  if (values.rois !== undefined) {
    const parsed = JSON.parse(readFileSync(values.rois, 'utf8'))
    rois = Array.isArray(parsed) ? parsed : (parsed.rois ?? [])
  }
  const [fileA, fileB] = positionals
  const result = diffImages(
    decodePng(readFileSync(fileA)),
    decodePng(readFileSync(fileB)),
    {
      background: values.bg ?? 'white',
      backgroundA: values['bg-a'],
      backgroundB: values['bg-b'],
      pad: toNumber('pad', values.pad, 8),
      maxShift: toNumber('max-shift', values['max-shift'], 4),
      maxSize: Math.max(1, toNumber('max-size', values['max-size'], 1024)),
      threshold: toNumber('threshold', values.threshold, 32),
      inkThreshold: toNumber('ink-threshold', values['ink-threshold'], 24),
      rois,
    },
  )
  const summary = { a: fileA, b: fileB, ...result.summary }
  const json = `${JSON.stringify(summary, null, 2)}\n`
  if (values.out !== undefined) {
    mkdirSync(values.out, { recursive: true })
    writeFileSync(join(values.out, 'summary.json'), json)
    writeFileSync(
      join(values.out, 'side-by-side.png'),
      encodePng(result.sideBySide),
    )
    writeFileSync(join(values.out, 'diff.png'), encodePng(result.heatmap))
  }
  stdout.write(json)
  return 0
}

if (
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    process.stderr.write(`diff-png: ${error.message}\n`)
    process.exitCode = 1
  }
}
