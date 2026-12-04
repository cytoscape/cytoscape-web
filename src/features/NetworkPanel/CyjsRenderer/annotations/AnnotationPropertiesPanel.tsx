import Close from '@mui/icons-material/Close'
import {
  Box,
  Button,
  IconButton,
  MenuItem,
  Paper,
  TextField,
  Typography,
} from '@mui/material'
import { useEffect, useRef, useState } from 'react'

import { modifyAnnotation } from '../../../../data/edit/annotationEdits'
import { useAnnotationStore } from '../../../../data/hooks/stores/AnnotationStore'
import {
  type Annotation,
  ANNOTATION_TYPE_LABELS,
  type AnnotationInputValue,
  type AnnotationValue,
  colorToHex,
  type CreatableAnnotationType,
  CREATABLE_TYPES,
  formatGradient,
  type Gradient,
  type GradientPoint,
  type GradientStop,
  hexToColor,
  legacyGradient,
  legacyGradientPatch,
  parseGradient,
} from '../../../../models/AnnotationModel'
import type { IdType } from '../../../../models/IdType'

/** `data-testid` of the panel; e2e specs find its fields under it. */
export const ANNOTATION_PROPERTIES_TESTID = 'annotation-properties'

type Fields = Readonly<Record<string, AnnotationInputValue | undefined>>

/** Desktop's shape names (desktop-audit §3.1). `CUSTOM` is kept, not offered. */
const SHAPES: readonly [string, string][] = [
  ['RECTANGLE', 'Rectangle'],
  ['ROUNDEDRECTANGLE', 'Rounded Rectangle'],
  ['ELLIPSE', 'Ellipse'],
  ['TRIANGLE', 'Triangle'],
  ['PENTAGON', 'Pentagon'],
  ['STAR5', '5-Pointed Star'],
  ['HEXAGON', 'Hexagon'],
  ['STAR6', '6-Pointed Star'],
  ['OCTAGON', 'Octagon'],
  ['PARALLELOGRAM', 'Parallelogram'],
  ['V', 'V'],
  ['DIAMOND', 'Diamond'],
]

/** Arrow heads by ordinal (desktop-audit §3.2). */
const HEADS: readonly [number, string][] = [
  [5, 'No Arrow'],
  [4, 'Open Arrow'],
  [1, 'Closed Arrow'],
  [2, 'Concave Arrow'],
  [7, 'Triangular Head'],
  [0, 'Circle'],
  [3, 'Diamond'],
  [6, 'X Arrow'],
  [8, 'T-Shape'],
]

const FONT_STYLES: readonly [number, string][] = [
  [0, 'Plain'],
  [1, 'Bold'],
  [2, 'Italic'],
  [3, 'Bold and Italic'],
]

const FONTS = [
  'Arial',
  'Helvetica',
  'Times New Roman',
  'Courier New',
  'Verdana',
  'Georgia',
  'SansSerif',
  'Serif',
  'Monospaced',
]

/** Why a text value cannot be stored, or `undefined`. */
const storable = (value: string): string | undefined =>
  /[|=]/.test(value) ? 'Desktop annotations cannot store | or =.' : undefined

/** Desktop joins lines with the two characters `\n` (desktop-audit §1.2). */
const toLines = (text: string): string => text.replace(/\\n/g, '\n')
const fromLines = (text: string): string => text.replace(/\r?\n/g, '\\n')
const firstLine = (text: string): string =>
  text.split('\\n').find((line) => line.trim() !== '') ?? text

const numberOf = (value: AnnotationValue | undefined, fallback: number) => {
  const n = typeof value === 'number' ? value : Number(value)
  return value === undefined || value === '' || !Number.isFinite(n)
    ? fallback
    : n
}

const clamp = (n: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, n))

/** An ARGB alpha byte (0-255) as the 0-100 opacity Desktop shows. */
const alphaToPercent = (alpha: number): number =>
  Math.round((alpha * 100) / 255)
/** A typed 0-100 opacity as an alpha byte. */
const percentToAlpha = (value: string): number =>
  Math.round((clamp(Number(value), 0, 100) * 255) / 100)

interface TextProps {
  readonly label: string
  readonly field: string
  readonly value: string
  readonly onCommit: (value: string) => void
  readonly multiline?: boolean
  readonly numeric?: boolean
}

/** A text box that writes on blur or Enter, one undo entry per write. */
const CommitField = ({
  label,
  field,
  value,
  onCommit,
  multiline = false,
  numeric = false,
}: TextProps): JSX.Element => {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const problem = numeric
    ? Number.isFinite(Number(draft)) && draft.trim() !== ''
      ? undefined
      : 'Enter a number.'
    : storable(draft)
  const commit = (): void => {
    if (draft === value) return
    if (problem !== undefined) {
      setDraft(value)
      return
    }
    onCommit(draft)
  }
  return (
    <TextField
      label={label}
      size="small"
      fullWidth
      margin="dense"
      multiline={multiline}
      minRows={multiline ? 2 : undefined}
      value={draft}
      error={problem !== undefined}
      helperText={problem}
      inputProps={{ 'data-testid': `annotation-prop-${field}` }}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && !multiline) commit()
        if (event.key === 'Escape') setDraft(value)
        event.stopPropagation()
      }}
    />
  )
}

interface SelectProps {
  readonly label: string
  readonly field: string
  readonly value: string | number
  readonly options: readonly (readonly [string | number, string])[]
  readonly onCommit: (value: string) => void
}

const SelectField = ({
  label,
  field,
  value,
  options,
  onCommit,
}: SelectProps): JSX.Element => {
  const known = options.some(([v]) => String(v) === String(value))
  return (
    <TextField
      select
      label={label}
      size="small"
      fullWidth
      margin="dense"
      value={String(value)}
      SelectProps={{
        MenuProps: { disablePortal: true },
        SelectDisplayProps: {
          'data-testid': `annotation-prop-${field}`,
        } as any,
      }}
      onChange={(event) => onCommit(event.target.value)}
    >
      {!known && <MenuItem value={String(value)}>{String(value)}</MenuItem>}
      {options.map(([v, name]) => (
        <MenuItem key={String(v)} value={String(v)}>
          {name}
        </MenuItem>
      ))}
    </TextField>
  )
}

interface ColorProps {
  readonly label: string
  readonly field: string
  readonly value: AnnotationValue | undefined
  readonly fallback: string
  readonly onCommit: (argb: number) => void
}

/**
 * A colour well. It writes on the native `change` event, fired once when
 * the picker closes, not on every `input` while dragging. The alpha already
 * in the value is kept.
 */
const ColorField = ({
  label,
  field,
  value,
  fallback,
  onCommit,
}: ColorProps): JSX.Element => {
  const ref = useRef<HTMLInputElement>(null)
  const current = colorToHex(value) ?? { hex: fallback, alpha: 255 }
  const commitRef = useRef(onCommit)
  commitRef.current = onCommit
  const alphaRef = useRef(current.alpha)
  alphaRef.current = current.alpha
  useEffect(() => {
    const input = ref.current
    if (input === null) return
    const onChange = (): void =>
      commitRef.current(hexToColor(input.value, alphaRef.current))
    input.addEventListener('change', onChange)
    return () => input.removeEventListener('change', onChange)
  }, [])
  // The input stays mounted, so its listener survives; an outside change
  // (undo, another field) updates the shown colour in place.
  useEffect(() => {
    if (ref.current !== null) ref.current.value = current.hex
  }, [current.hex])
  return (
    <Box
      component="label"
      sx={{ display: 'flex', alignItems: 'center', gap: 1, my: 0.5 }}
    >
      <input
        ref={ref}
        type="color"
        data-testid={`annotation-prop-${field}`}
        defaultValue={current.hex}
        style={{ width: 32, height: 24, padding: 0, border: 'none' }}
      />
      <Typography variant="body2">{label}</Typography>
    </Box>
  )
}

type FillMode = 'none' | 'colour' | 'linear' | 'radial' | 'other'

const FILL_MODES: readonly [FillMode, string][] = [
  ['none', 'None'],
  ['colour', 'Colour'],
  ['linear', 'Linear gradient'],
  ['radial', 'Radial gradient'],
]

/** Linear end points as `x1,y1;x2,y2`, fractions of the box. */
const DIRECTIONS: readonly [string, string][] = [
  ['0,0;1,0', 'Left to right'],
  ['1,0;0,0', 'Right to left'],
  ['0,0;0,1', 'Top to bottom'],
  ['0,1;0,0', 'Bottom to top'],
  ['0,0;1,1', 'Diagonal down'],
  ['0,1;1,0', 'Diagonal up'],
]

const DEFAULT_FILL = hexToColor('#c0c0c0')
const WHITE = hexToColor('#ffffff')

/**
 * The fill a shape shows: a pre-3.8 `fillType` gradient first, as the
 * painter reads it, then `fillColor` as a gradient or a colour. A
 * `fillColor` that is neither is `other`: it shows no colour well, so no
 * pick can overwrite it unasked.
 */
const fillOf = (
  f: Annotation['fields'],
): { mode: FillMode; gradient?: Gradient } => {
  const gradient = legacyGradient(f) ?? parseGradient(f['fillColor'])
  if (gradient !== undefined) {
    return { mode: gradient.kind, gradient }
  }
  if (f['fillColor'] === undefined) return { mode: 'none' }
  return colorToHex(f['fillColor']) === undefined
    ? { mode: 'other' }
    : { mode: 'colour' }
}

const pointText = (p: GradientPoint): string => `${p[0]},${p[1]}`

interface FillProps {
  readonly fields: Annotation['fields']
  readonly commit: (fields: Fields) => void
}

/**
 * Fill mode None / Colour / Linear / Radial, and the colour or the
 * gradient's stops. Each change is one write of `fillColor`.
 */
const FillEditor = ({ fields: f, commit }: FillProps): JSX.Element => {
  const { mode, gradient } = fillOf(f)
  const stops = gradient?.stops ?? []
  const shown = colorToHex(f['fillColor'])
  // The colour a mode change starts from: the first stop, the fill colour,
  // or Desktop's default grey.
  const current =
    stops[0]?.color ??
    (shown === undefined ? DEFAULT_FILL : hexToColor(shown.hex, shown.alpha))
  const writeGradient = (next: Gradient): void =>
    commit({ fillColor: formatGradient(next) })
  const setStops = (next: GradientStop[]): void => {
    if (gradient !== undefined) writeGradient({ ...gradient, stops: next })
  }

  const changeMode = (next: string): void => {
    if (next === mode) return
    const kept: readonly GradientStop[] =
      stops.length > 0
        ? stops
        : [
            { position: 0, color: current },
            { position: 1, color: WHITE },
          ]
    if (next === 'none') commit({ fillColor: undefined })
    else if (next === 'colour') commit({ fillColor: current })
    else if (next === 'linear')
      writeGradient({ kind: 'linear', start: [0, 0], end: [1, 0], stops: kept })
    else if (next === 'radial')
      writeGradient({
        kind: 'radial',
        center: [0.5, 0.5],
        focus: [0.5, 0.5],
        radius: 0.5,
        stops: kept,
      })
  }

  const addStop = (): void => {
    const last = stops[stops.length - 1]
    const before = stops[stops.length - 2]
    const position =
      before === undefined ? 1 : (before.position + last.position) / 2
    setStops([...stops, { position, color: last?.color ?? WHITE }])
  }

  return (
    <>
      <SelectField
        label="Fill"
        field="fillMode"
        value={mode}
        options={
          mode === 'other'
            ? [...FILL_MODES, ['other', 'Other (kept)']]
            : FILL_MODES
        }
        onCommit={changeMode}
      />
      {mode === 'colour' && (
        <ColorField
          label="Fill color"
          field="fillColor"
          value={f['fillColor']}
          fallback="#c0c0c0"
          onCommit={(fillColor) => commit({ fillColor })}
        />
      )}
      {gradient?.kind === 'linear' && (
        <SelectField
          label="Direction"
          field="fillDirection"
          value={`${pointText(gradient.start)};${pointText(gradient.end)}`}
          options={DIRECTIONS}
          onCommit={(v) => {
            const [start, end] = v
              .split(';')
              .map((p) => p.split(',').map(Number) as [number, number])
            writeGradient({ ...gradient, start, end })
          }}
        />
      )}
      {gradient !== undefined && (
        <>
          {stops.map((stop, i) => (
            <Box key={i} sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
              <ColorField
                label={`Stop ${i + 1}`}
                field={`fillStop${i}Color`}
                value={stop.color}
                fallback="#ffffff"
                onCommit={(color) =>
                  setStops(stops.map((s, j) => (j === i ? { ...s, color } : s)))
                }
              />
              <CommitField
                label="At (0-100)"
                field={`fillStop${i}Position`}
                numeric
                value={String(Math.round(stop.position * 1000) / 10)}
                onCommit={(v) =>
                  setStops(
                    stops.map((s, j) =>
                      j === i
                        ? { ...s, position: clamp(Number(v), 0, 100) / 100 }
                        : s,
                    ),
                  )
                }
              />
              {stops.length > 2 && (
                <IconButton
                  size="small"
                  aria-label={`Remove stop ${i + 1}`}
                  data-testid={`annotation-prop-fillStop${i}Remove`}
                  onClick={() => setStops(stops.filter((_, j) => j !== i))}
                >
                  <Close fontSize="small" />
                </IconButton>
              )}
            </Box>
          ))}
          <Button
            size="small"
            data-testid="annotation-prop-fillStopAdd"
            onClick={addStop}
          >
            Add stop
          </Button>
        </>
      )}
    </>
  )
}

const isCreatable = (type: string): type is CreatableAnnotationType =>
  (CREATABLE_TYPES as readonly string[]).includes(type)

interface PanelProps {
  readonly networkId: IdType
}

/**
 * Properties of the one selected annotation (Desktop's Appearance tab,
 * desktop-audit §2.5). It opens after a create, on double-click of a shape,
 * image or arrow, and from "Modify Annotation...". Each committed field is one "Modify Annotation" undo entry
 * and becomes the style the next annotation of the type inherits.
 */
export const AnnotationPropertiesPanel = ({
  networkId,
}: PanelProps): JSX.Element | null => {
  const open = useAnnotationStore((s) => s.propertiesOpen)
  const selected = useAnnotationStore((s) => s.selected[networkId])
  const list = useAnnotationStore((s) => s.annotations[networkId])
  const setOpen = useAnnotationStore((s) => s.setPropertiesOpen)
  if (!open || selected === undefined || selected.length !== 1) {
    return null
  }
  const annotation = list?.find(
    (a) => a.uuid.toLowerCase() === selected[0].toLowerCase(),
  )
  if (annotation === undefined || !isCreatable(annotation.type)) {
    return null
  }
  return (
    <Paper
      data-testid={ANNOTATION_PROPERTIES_TESTID}
      data-annotation={annotation.uuid}
      // A non-modal dialog. The role also lets its clicks through NetworkTab,
      // which swallows clicks inside an inactive renderer.
      role="dialog"
      aria-label={`${ANNOTATION_TYPE_LABELS[annotation.type]} annotation properties`}
      elevation={4}
      onMouseDown={(event) => event.stopPropagation()}
      sx={{
        position: 'absolute',
        top: 8,
        right: 8,
        width: 260,
        maxHeight: 'calc(100% - 16px)',
        overflowY: 'auto',
        zIndex: 2,
        p: 1.5,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center' }}>
        <Typography variant="subtitle2" sx={{ flexGrow: 1 }}>
          {ANNOTATION_TYPE_LABELS[annotation.type]} Annotation
        </Typography>
        <IconButton
          size="small"
          aria-label="Close annotation properties"
          data-testid="annotation-properties-close"
          onClick={() => setOpen(false)}
        >
          <Close fontSize="small" />
        </IconButton>
      </Box>
      <Fields
        key={annotation.uuid}
        annotation={annotation}
        type={annotation.type}
        commit={(fields) =>
          modifyAnnotation(networkId, annotation.uuid, fields)
        }
      />
    </Paper>
  )
}

interface FieldsProps {
  readonly annotation: Annotation
  readonly type: CreatableAnnotationType
  readonly commit: (fields: Fields) => void
}

const Fields = ({
  annotation,
  type,
  commit: write,
}: FieldsProps): JSX.Element => {
  const f = annotation.fields
  // Any edit rewrites a pre-3.8 gradient as lingrad(...): the painter reads
  // fillType first, so a fill written beside it would not show.
  const legacy = legacyGradientPatch(f)
  const commit = (fields: Fields): void =>
    write(legacy === undefined ? fields : { ...legacy, ...fields })
  const text = (key: string): string =>
    f[key] === undefined ? '' : String(f[key])
  const num = (key: string, fallback: number): number =>
    numberOf(f[key], fallback)
  const hasText = type === 'Text' || type === 'BoundedText'
  const hasShape = type === 'Shape' || type === 'BoundedText'
  const hasBox = hasShape || type === 'Image'
  const hasBorder = hasShape || type === 'Image'
  // Arrow opacity is the alpha byte of the ARGB colour; there is no field.
  const line = colorToHex(f['lineColor']) ?? { hex: '#000000', alpha: 255 }

  const commitText = (value: string): void => {
    const next = fromLines(value)
    const before = text('text')
    // A name that follows the text keeps following it (Desktop
    // `TextAnnotationImpl.java:128-136`). `setAnnotationText` in
    // `annotationEdits.ts` is the same rule for the canvas text box.
    const follows = text('name') === firstLine(before) || text('name') === ''
    commit(follows ? { text: next, name: firstLine(next) } : { text: next })
  }

  return (
    <>
      <CommitField
        label="Name"
        field="name"
        value={text('name')}
        onCommit={(name) => commit({ name })}
      />
      {hasText && (
        <>
          <CommitField
            label="Text"
            field="text"
            multiline
            value={toLines(text('text'))}
            onCommit={commitText}
          />
          <SelectField
            label="Font"
            field="fontFamily"
            value={text('fontFamily') || 'Arial'}
            options={FONTS.map((font) => [font, font] as const)}
            onCommit={(fontFamily) => commit({ fontFamily })}
          />
          <SelectField
            label="Style"
            field="fontStyle"
            value={num('fontStyle', 0)}
            options={FONT_STYLES}
            onCommit={(v) => commit({ fontStyle: Number(v) })}
          />
          <CommitField
            label="Size"
            field="fontSize"
            numeric
            value={String(num('fontSize', 12))}
            onCommit={(v) =>
              commit({ fontSize: Math.max(1, Math.round(Number(v))) })
            }
          />
          <ColorField
            label="Text color"
            field="color"
            value={f['color']}
            fallback="#000000"
            onCommit={(color) => commit({ color })}
          />
        </>
      )}
      {hasShape && (
        <>
          <SelectField
            label="Shape"
            field="shapeType"
            value={text('shapeType') || 'RECTANGLE'}
            options={SHAPES}
            onCommit={(shapeType) => commit({ shapeType })}
          />
          <FillEditor fields={f} commit={commit} />
          {fillOf(f).mode !== 'none' && (
            <>
              <CommitField
                label="Fill opacity (0-100)"
                field="fillOpacity"
                numeric
                value={String(num('fillOpacity', 100))}
                onCommit={(v) =>
                  commit({
                    fillOpacity: Math.min(100, Math.max(0, Number(v))),
                  })
                }
              />
            </>
          )}
        </>
      )}
      {type === 'Image' && (
        <>
          <CommitField
            label="Opacity (0-100)"
            field="opacity"
            numeric
            value={String(Math.round(num('opacity', 1) * 100))}
            onCommit={(v) =>
              commit({ opacity: Math.min(100, Math.max(0, Number(v))) / 100 })
            }
          />
          <Box sx={{ display: 'flex', gap: 1 }}>
            {(
              [
                ['brightness', 'Brightness'],
                ['contrast', 'Contrast'],
              ] as const
            ).map(([key, label]) => (
              <CommitField
                key={key}
                label={`${label} (-100-100)`}
                field={key}
                numeric
                value={String(num(key, 0))}
                onCommit={(v) =>
                  // Desktop's sliders run -100..100 in whole steps.
                  commit({ [key]: clamp(Math.round(Number(v)), -100, 100) })
                }
              />
            ))}
          </Box>
        </>
      )}
      {hasBorder && (
        <>
          <ColorField
            label="Border color"
            field="edgeColor"
            value={f['edgeColor']}
            fallback="#000000"
            onCommit={(edgeColor) => commit({ edgeColor })}
          />
          <CommitField
            label="Border width"
            field="edgeThickness"
            numeric
            value={String(num('edgeThickness', 1))}
            onCommit={(v) => commit({ edgeThickness: Math.max(0, Number(v)) })}
          />
          <CommitField
            label="Border opacity (0-100)"
            field="edgeOpacity"
            numeric
            value={String(num('edgeOpacity', 100))}
            onCommit={(v) =>
              commit({ edgeOpacity: Math.min(100, Math.max(0, Number(v))) })
            }
          />
        </>
      )}
      {hasBox && (
        <Box sx={{ display: 'flex', gap: 1 }}>
          <CommitField
            label="Width"
            field="width"
            numeric
            value={String(num('width', 100))}
            onCommit={(v) => commit({ width: Math.max(1, Number(v)) })}
          />
          <CommitField
            label="Height"
            field="height"
            numeric
            value={String(num('height', 100))}
            onCommit={(v) => commit({ height: Math.max(1, Number(v)) })}
          />
        </Box>
      )}
      {type === 'Arrow' && (
        <>
          <ColorField
            label="Line color"
            field="lineColor"
            value={f['lineColor']}
            fallback="#000000"
            onCommit={(lineColor) => commit({ lineColor })}
          />
          <Box sx={{ display: 'flex', gap: 1 }}>
            <CommitField
              label="Line width"
              field="lineThickness"
              numeric
              value={String(num('lineThickness', 1))}
              onCommit={(v) =>
                commit({ lineThickness: Math.max(0, Number(v)) })
              }
            />
            <CommitField
              label="Opacity (0-100)"
              field="lineOpacity"
              numeric
              value={String(alphaToPercent(line.alpha))}
              onCommit={(v) =>
                commit({ lineColor: hexToColor(line.hex, percentToAlpha(v)) })
              }
            />
          </Box>
          {(['source', 'target'] as const).map((end) => {
            const key = `${end}Color`
            // An unset head draws in the line colour (annotationPainter.ts).
            const head = colorToHex(f[key]) ?? line
            return (
              <Box key={end} sx={{ mt: 1 }}>
                <Box sx={{ display: 'flex', gap: 1 }}>
                  <SelectField
                    label={end === 'source' ? 'Source head' : 'Target head'}
                    field={`${end}Type`}
                    value={num(`${end}Type`, 5)}
                    options={HEADS}
                    onCommit={(v) => commit({ [`${end}Type`]: Number(v) })}
                  />
                  <CommitField
                    label="Size"
                    field={`${end}Size`}
                    numeric
                    value={String(num(`${end}Size`, 1))}
                    onCommit={(v) =>
                      commit({ [`${end}Size`]: Math.max(0, Number(v)) })
                    }
                  />
                </Box>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                  <ColorField
                    label="Head color"
                    field={key}
                    value={f[key] ?? f['lineColor']}
                    fallback="#000000"
                    onCommit={(color) => commit({ [key]: color })}
                  />
                  <CommitField
                    label="Opacity (0-100)"
                    field={`${end}Opacity`}
                    numeric
                    value={String(alphaToPercent(head.alpha))}
                    onCommit={(v) =>
                      commit({ [key]: hexToColor(head.hex, percentToAlpha(v)) })
                    }
                  />
                </Box>
              </Box>
            )
          })}
        </>
      )}
      {type !== 'Arrow' && (
        <CommitField
          label="Rotation (degrees)"
          field="rotation"
          numeric
          value={String(num('rotation', 0))}
          onCommit={(v) => {
            // Desktop normalises to [-180, 180] (desktop-audit §1.3).
            const r = ((((Number(v) + 180) % 360) + 360) % 360) - 180
            commit({ rotation: r })
          }}
        />
      )}
    </>
  )
}
