import { IMPORTED_STYLE_NAME } from '../VisualStyleSet'
import { normalizeStyleName } from './sharedStyleImpl'

/** Longest part of a network name used in a style name, in characters. */
const MAX_NETWORK_PART_LENGTH = 35

/**
 * A network name cut to the limit: at the last word that ends in its second
 * half, otherwise inside a word, since "Yeast…" would say too little of
 * "Yeast Phosphoproteomic-Regulatory-Network".
 */
const shorten = (name: string): string => {
  // Code points, so that a cut never splits a surrogate pair
  const chars = Array.from(name)
  if (chars.length <= MAX_NETWORK_PART_LENGTH) {
    return name
  }
  // A blank right after the limit means the last word fits whole
  const lastBlank = chars.lastIndexOf(' ', MAX_NETWORK_PART_LENGTH)
  const end =
    lastBlank >= MAX_NETWORK_PART_LENGTH / 2
      ? lastBlank
      : MAX_NETWORK_PART_LENGTH
  const cut = chars.slice(0, end).join('')
  // "Pathway - Homo" cut after the dash reads "Pathway…", not "Pathway -…"
  return `${cut.replace(/[\s\-–—_:;,.|/([]+$/, '') || cut}…`
}

/**
 * The name given to a style whose CX2 document does not name it: the
 * network's name, shortened, and "Style". `networkName` comes from the
 * document's `networkAttributes`, so it can be any value; one that is not
 * usable text gives {@link IMPORTED_STYLE_NAME}.
 *
 * Export relies on this being deterministic: a style that still has this name
 * is written without one (`styleSetNeedsCustomAspect`).
 */
export const importedStyleName = (networkName: unknown): string => {
  const name =
    typeof networkName === 'string' ? normalizeStyleName(networkName) : ''
  if (name === '') {
    return IMPORTED_STYLE_NAME
  }
  const short = shorten(name)
  return /\bstyle$/i.test(short) ? short : `${short} Style`
}
