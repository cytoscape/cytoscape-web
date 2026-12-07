/**
 * Colors for discrete mappings and categorical chart series: a fixed,
 * colorblind-friendly qualitative palette (Okabe–Ito, then Tol's muted set).
 */
export const DISCRETE_PALETTE: readonly string[] = [
  '#0072B2',
  '#E69F00',
  '#009E73',
  '#CC79A7',
  '#56B4E9',
  '#D55E00',
  '#F0E442',
  '#332288',
  '#117733',
  '#882255',
  '#44AA99',
  '#999933',
]

/** Evenly spaced sizes, largest first, for a discrete size mapping. */
export const discreteSizes = (count: number, min = 20, max = 80): number[] => {
  if (count <= 0) return []
  if (count === 1) return [max]
  const step = (max - min) / (count - 1)
  return Array.from({ length: count }, (_, i) => Math.round(max - i * step))
}
