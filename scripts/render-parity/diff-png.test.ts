// @vitest-environment node
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

import {
  composite,
  createImage,
  decodePng,
  diffImages,
  encodePng,
  main,
  parseColor,
} from './diff-png.mjs'

type Image = { width: number; height: number; data: Uint8ClampedArray }
type Rgba = [number, number, number, number?]

const WHITE: Rgba = [255, 255, 255, 255]
const BLACK: Rgba = [0, 0, 0, 255]

const fillRect = (
  img: Image,
  x: number,
  y: number,
  w: number,
  h: number,
  [r, g, b, a = 255]: Rgba,
): Image => {
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      img.data.set([r, g, b, a], (yy * img.width + xx) * 4)
    }
  }
  return img
}

const fillCircle = (
  img: Image,
  cx: number,
  cy: number,
  radius: number,
  [r, g, b, a = 255]: Rgba,
): Image => {
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= radius ** 2) {
        img.data.set([r, g, b, a], (y * img.width + x) * 4)
      }
    }
  }
  return img
}

/** A 40x40 white canvas with one black 20x20 square at (x, y). */
const square = (x = 10, y = 10): Image =>
  fillRect(createImage(40, 40, WHITE), x, y, 20, 20, BLACK)

/** A PNG built by hand, for color types and bit depths encodePng never writes. */
const rawPng = (
  width: number,
  height: number,
  bitDepth: number,
  colorType: number,
  rows: number[][],
  extra: [string, number[]][] = [],
): Buffer => {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = bitDepth
  ihdr[9] = colorType
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...extra.map(([type, data]) => chunk(type, Buffer.from(data))),
    chunk('IDAT', deflateSync(Buffer.from(rows.flat()))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const pixel = (img: Image, x: number, y: number): number[] =>
  Array.from(
    img.data.subarray((y * img.width + x) * 4, (y * img.width + x + 1) * 4),
  )

describe('PNG codec', () => {
  it('round-trips RGBA through encode and decode', () => {
    const img = fillRect(
      createImage(5, 3, [10, 20, 30, 40]),
      1,
      1,
      2,
      1,
      [200, 100, 50, 255],
    )
    const back = decodePng(encodePng(img))
    expect(back.width).toBe(5)
    expect(back.height).toBe(3)
    expect(Array.from(back.data)).toEqual(Array.from(img.data))
  })

  it('decodes 2-bit indexed color with tRNS alpha', () => {
    // Row filter 0; four 2-bit indices per byte: 0 1 2 3
    const png = rawPng(
      4,
      1,
      2,
      3,
      [[0, 0b00011011]],
      [
        ['PLTE', [255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 9, 9]],
        ['tRNS', [0, 128]],
      ],
    )
    const img = decodePng(png)
    expect(pixel(img, 0, 0)).toEqual([255, 0, 0, 0])
    expect(pixel(img, 1, 0)).toEqual([0, 255, 0, 128])
    expect(pixel(img, 2, 0)).toEqual([0, 0, 255, 255])
    expect(pixel(img, 3, 0)).toEqual([9, 9, 9, 255])
  })

  it('decodes 16-bit grayscale and undoes Sub, Up, Average and Paeth filters', () => {
    // 2x1 16-bit gray, Sub filter: second sample = 0x1000 + 0x2000
    const gray = decodePng(rawPng(2, 1, 16, 0, [[1, 0x10, 0, 0x20, 0]]))
    expect(pixel(gray, 0, 0)).toEqual([0x10, 0x10, 0x10, 255])
    expect(pixel(gray, 1, 0)).toEqual([0x30, 0x30, 0x30, 255])

    // 1x4 8-bit RGB: row 0 raw, then Up, Average, Paeth against it
    const rgb = decodePng(
      rawPng(1, 4, 8, 2, [
        [0, 10, 20, 30],
        [2, 1, 2, 3],
        [3, 1, 1, 1],
        [4, 0, 0, 0],
      ]),
    )
    expect(pixel(rgb, 0, 1)).toEqual([11, 22, 33, 255])
    // Average of left (0) and up (11, 22, 33), floored, plus 1
    expect(pixel(rgb, 0, 2)).toEqual([6, 12, 17, 255])
    // Paeth with no left neighbor predicts up
    expect(pixel(rgb, 0, 3)).toEqual([6, 12, 17, 255])
  })

  it('rejects files that are not PNGs', () => {
    expect(() => decodePng(Buffer.from('GIF89a'))).toThrow('not a PNG file')
  })
})

describe('compositing', () => {
  it('parses hex, rgb() and named colors', () => {
    expect(parseColor('#fff')).toEqual([255, 255, 255])
    expect(parseColor('#336699')).toEqual([0x33, 0x66, 0x99])
    expect(parseColor('rgb(1, 2, 3)')).toEqual([1, 2, 3])
    expect(parseColor('black')).toEqual([0, 0, 0])
    expect(() => parseColor('chartreuse-ish')).toThrow('unrecognized color')
  })

  it('blends partial alpha over the background', () => {
    const flat = composite(createImage(1, 1, [255, 0, 0, 128]), [0, 0, 255])
    expect(pixel(flat, 0, 0)).toEqual([128, 0, 127, 255])
  })
})

describe('diffImages', () => {
  it('scores identical images as a perfect match', () => {
    const { summary } = diffImages(square(), square())
    expect(summary.ssim).toBe(1)
    expect(summary.pixelDiffRatio).toBe(0)
    expect(summary.inkIoU).toBe(1)
    expect(summary.shift).toEqual({ dx: 0, dy: 0 })
    expect(summary.inkAspectRatio.delta).toBe(0)
    // 20 px of ink plus 8 px of padding on each side
    expect([summary.width, summary.height]).toEqual([36, 36])
  })

  it('absorbs a translated render by trimming to the ink box', () => {
    const { summary } = diffImages(square(10, 10), square(17, 3))
    expect(summary.inkBox.b).toEqual({ x: 17, y: 3, width: 20, height: 20 })
    expect(summary.ssim).toBe(1)
    expect(summary.pixelDiffRatio).toBe(0)
  })

  it('finds the shift that aligns content inside an unchanged frame', () => {
    // Corner dots pin both ink boxes to the whole canvas; only the square moves
    const framed = (x: number, y: number): Image => {
      const img = fillRect(createImage(50, 50, WHITE), x, y, 20, 20, BLACK)
      fillRect(img, 0, 0, 1, 1, [200, 200, 200])
      return fillRect(img, 49, 49, 1, 1, [200, 200, 200])
    }
    const { summary } = diffImages(framed(15, 15), framed(18, 17))
    expect(summary.shift).toEqual({ dx: -3, dy: -2 })
    expect(summary.inkIoU).toBeGreaterThan(0.9)
    expect(summary.pixelDiffRatio).toBeLessThan(0.01)
  })

  it('matches the same drawing rendered at twice the scale', () => {
    const big = fillRect(createImage(80, 80, WHITE), 20, 20, 40, 40, BLACK)
    const { summary } = diffImages(square(), big)
    expect(summary.scale.b).toBe(0.5)
    expect(summary.ssim).toBeGreaterThan(0.95)
    expect(summary.inkIoU).toBeGreaterThan(0.95)
  })

  it('flags a fill color change but keeps the ink overlap', () => {
    const red = fillRect(
      createImage(40, 40, WHITE),
      10,
      10,
      20,
      20,
      [255, 0, 0],
    )
    const blue = fillRect(
      createImage(40, 40, WHITE),
      10,
      10,
      20,
      20,
      [0, 0, 255],
    )
    const { summary, heatmap } = diffImages(red, blue)
    expect(summary.inkIoU).toBe(1)
    expect(summary.ssim).toBeLessThan(0.95)
    // The 20x20 fill inside the 36x36 canvas
    expect(summary.pixelDiffRatio).toBeCloseTo(400 / 1296, 2)
    // Heatmap: red in the middle, faded background at the corner
    expect(pixel(heatmap, 18, 18)).toEqual([255, 0, 0, 255])
    expect(pixel(heatmap, 0, 0)).toEqual([255, 255, 255, 255])
  })

  it('flags a shape change through ink IoU', () => {
    const circle = fillCircle(createImage(40, 40, WHITE), 20, 20, 10, BLACK)
    const { summary } = diffImages(square(), circle)
    expect(summary.inkIoU).toBeLessThan(0.85)
    expect(summary.inkIoU).toBeGreaterThan(0.7)
    expect(summary.pixelDiffRatio).toBeGreaterThan(0)
    expect(summary.inkAspectRatio.delta).toBe(0)
  })

  it('reports the ink aspect-ratio change of a stretched render', () => {
    const wide = fillRect(createImage(60, 40, WHITE), 10, 10, 40, 20, BLACK)
    const { summary } = diffImages(square(), wide)
    expect(summary.inkAspectRatio).toEqual({ a: 1, b: 2, delta: 0.5 })
  })

  it('ignores one-pixel anti-aliasing halos', () => {
    // B's square edge carries a gray halo one pixel wide
    const haloed = square()
    fillRect(haloed, 9, 9, 22, 1, [128, 128, 128])
    fillRect(haloed, 9, 30, 22, 1, [128, 128, 128])
    fillRect(haloed, 9, 10, 1, 20, [128, 128, 128])
    fillRect(haloed, 30, 10, 1, 20, [128, 128, 128])
    const { summary } = diffImages(square(), haloed)
    expect(summary.pixelDiffRatio).toBe(0)
    expect(summary.ssim).toBeLessThan(1)
  })

  it('composites a transparent render onto the declared background', () => {
    const bg: Rgba = [0x33, 0x66, 0x99, 255]
    const transparent = fillRect(
      createImage(40, 40, [0, 0, 0, 0]),
      10,
      10,
      20,
      20,
      BLACK,
    )
    const opaque = fillRect(createImage(40, 40, bg), 10, 10, 20, 20, BLACK)
    const { summary, sideBySide } = diffImages(transparent, opaque, {
      background: '#336699',
    })
    expect(summary.background).toEqual({ a: '#336699', b: '#336699' })
    expect(summary.inkBox.a).toEqual({ x: 10, y: 10, width: 20, height: 20 })
    expect(summary.ssim).toBe(1)
    expect(summary.pixelDiffRatio).toBe(0)
    // Side by side: two 36 px panels and an 8 px gap, painted on the bg
    expect([sideBySide.width, sideBySide.height]).toEqual([80, 36])
    expect(pixel(sideBySide, 38, 0)).toEqual([0x33, 0x66, 0x99, 255])

    // On white, the transparent side's padding no longer matches the other's
    expect(
      diffImages(transparent, opaque, {
        background: '#336699',
        backgroundA: 'white',
      }).summary.pixelDiffRatio,
    ).toBeGreaterThan(0.5)
  })

  it('scores each region of interest and names the worst', () => {
    const pair = (second: Rgba): Image => {
      const img = fillRect(createImage(40, 40, WHITE), 2, 2, 16, 16, BLACK)
      return fillRect(img, 22, 22, 16, 16, second)
    }
    const { summary } = diffImages(pair(BLACK), pair([255, 0, 0]), {
      rois: [
        { name: 'top-left', x: 0, y: 0, width: 0.5, height: 0.5 },
        { name: 'bottom-right', x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
      ],
    })
    const [topLeft, bottomRight] = summary.rois
    expect(topLeft).toMatchObject({
      name: 'top-left',
      box: { x: 0, y: 0, width: 26, height: 26 },
      ssim: 1,
      pixelDiffRatio: 0,
      inkIoU: 1,
    })
    expect(bottomRight.name).toBe('bottom-right')
    expect(bottomRight.ssim).toBeLessThan(1)
    expect(bottomRight.pixelDiffRatio).toBeGreaterThan(0.3)
    expect(summary.worstRoi).toBe('bottom-right')
  })
})

describe('CLI', () => {
  it('writes the summary and both artifacts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'diff-png-'))
    const a = join(dir, 'a.png')
    const b = join(dir, 'b.png')
    const rois = join(dir, 'rois.json')
    writeFileSync(a, encodePng(square()))
    writeFileSync(b, encodePng(square(12, 11)))
    writeFileSync(
      rois,
      JSON.stringify({
        rois: [{ name: 'all', x: 0, y: 0, width: 1, height: 1 }],
      }),
    )
    let printed = ''
    const out = join(dir, 'out')

    const code = main([a, b, '--out', out, '--rois', rois, '--bg', '#fff'], {
      stdout: { write: (text: string) => (printed += text) },
    })

    expect(code).toBe(0)
    const summary = JSON.parse(readFileSync(join(out, 'summary.json'), 'utf8'))
    expect(JSON.parse(printed)).toEqual(summary)
    expect(summary).toMatchObject({ a, b, ssim: 1, worstRoi: 'all' })
    expect(decodePng(readFileSync(join(out, 'diff.png'))).width).toBe(36)
    expect(decodePng(readFileSync(join(out, 'side-by-side.png'))).width).toBe(
      80,
    )
  })

  it('prints usage and exits 2 without two files', () => {
    let printed = ''
    const code = main(['only-one.png'], {
      stdout: { write: (text: string) => (printed += text) },
    })
    expect(code).toBe(2)
    expect(printed).toMatch(/^usage:/)
  })
})
