import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const DIR = join(__dirname, '../../../../test/fixtures/annotations')

export const CLASS = 'org.cytoscape.view.presentation.annotations'
export const UUID_A = '6723bbfb-39e1-49b5-83a3-b31b33426b53'
export const UUID_B = 'b19f58ab-f615-4fc2-b9cf-20915f6e7ba8'
export const UUID_C = '0e0c5b8e-3c4a-4c4f-9a57-0d4f3f1f0a11'

export const pipe = (fields: Record<string, string | undefined>): string =>
  Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${value}`)
    .join('|')

/** A shape annotation as Desktop writes one, with `fields` overriding. */
export const shape = (
  fields: Record<string, string | undefined> = {},
): string =>
  pipe({
    type: `${CLASS}.ShapeAnnotation`,
    uuid: UUID_A,
    canvas: 'foreground',
    name: 'Rectangle',
    x: '300.0',
    y: '650.5',
    z: '0',
    width: '285.3',
    height: '50.6',
    shapeType: 'RECTANGLE',
    ...fields,
  })

/** An arrow from `UUID_A` to a free point, with `fields` overriding. */
export const arrow = (
  fields: Record<string, string | undefined> = {},
): string =>
  pipe({
    type: `${CLASS}.ArrowAnnotation`,
    uuid: UUID_B,
    canvas: 'foreground',
    name: 'Arrow 1',
    x: '0.0',
    y: '0.0',
    z: '1',
    sourceAnnotation: UUID_A,
    targetPoint: '10.0,20.0',
    ...fields,
  })

/** The `test/fixtures/annotations` CX2 files, by file name. */
export const annotationFixtures = (): { name: string; cx2: unknown[] }[] =>
  readdirSync(DIR)
    .filter((name) => name.endsWith('.cx2'))
    .sort()
    .map((name) => ({
      name,
      cx2: JSON.parse(readFileSync(join(DIR, name), 'utf8')) as unknown[],
    }))

/** The `__Annotations` value of a CX2 document. */
export const annotationsOf = (cx2: unknown[]): unknown => {
  for (const entry of cx2 as Record<string, unknown>[]) {
    const elements = entry['networkAttributes'] as
      | Record<string, unknown>[]
      | undefined
    const found = elements?.find((e) => '__Annotations' in e)
    if (found !== undefined) {
      return found['__Annotations']
    }
  }
  return undefined
}
