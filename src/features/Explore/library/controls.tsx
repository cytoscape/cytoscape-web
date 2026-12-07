import {
  Alert,
  Box,
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  Slider as MuiSlider,
  Typography,
} from '@mui/material'
import { useIsStreaming, useStateField } from '../openui'
import { useState } from 'react'

import { CyDialog } from '../../../components/CyDialog'
import {
  type ActionResult,
  applyStyleMapping,
  createFilterFromRule,
  describeStyleChange,
  selectByRule,
} from '../actions/networkActions'
import type { Rule, StyleKind, StyleTarget } from '../model/exploreTypes'
import { describeRule } from '../model/rules'
import { useCurrentNetworkId } from './chartKit'

/** The result line under an action button. */
const ResultLine = ({
  result,
}: {
  result: ActionResult | null
}): JSX.Element | null =>
  result === null ? null : (
    <Typography
      variant="caption"
      color={result.ok ? 'text.secondary' : 'error'}
      data-testid="explore-action-result"
      sx={{ display: 'block', mt: 0.5 }}
    >
      {result.message}
    </Typography>
  )

export interface SliderProps {
  label: string
  value: unknown
  min: number
  max: number
  step?: number
}

/** A slider bound to a `$variable`, so charts and rules can follow it. */
export const ExploreSlider = ({
  label,
  value,
  min,
  max,
  step,
  fieldName,
}: SliderProps & { fieldName: string }): JSX.Element => {
  const field = useStateField<number>(fieldName, value as number)
  const lo = Math.min(min, max)
  const hi = Math.max(min, max)
  const current =
    typeof field.value === 'number' && Number.isFinite(field.value)
      ? Math.min(hi, Math.max(lo, field.value))
      : lo
  const resolution =
    step !== undefined && step > 0 ? step : (hi - lo) / 100 || 1
  return (
    <Box data-testid="explore-slider" sx={{ px: 1 }}>
      <Typography variant="caption" color="text.secondary">
        {label}: <b>{Number(current.toPrecision(4))}</b>
      </Typography>
      <MuiSlider
        size="small"
        min={lo}
        max={hi}
        step={resolution}
        value={current}
        onChange={(_, v) => field.setValue(v as number)}
        aria-label={label}
      />
    </Box>
  )
}

/** A rule as it reaches a button: a `Rule(...)` sub-component's props. */
export const ruleOf = (node: unknown): Rule | undefined => {
  const props = (node as { props?: unknown } | null)?.props
  if (props === null || typeof props !== 'object') return undefined
  return props as Rule
}

export const SelectButton = ({
  label,
  rule,
}: {
  label: string
  rule: Rule | undefined
}): JSX.Element => {
  const networkId = useCurrentNetworkId()
  const streaming = useIsStreaming()
  const [result, setResult] = useState<ActionResult | null>(null)
  return (
    <Box>
      <Button
        size="small"
        variant="contained"
        disabled={streaming || rule === undefined}
        data-testid="explore-select-button"
        title={
          rule !== undefined ? `Select where ${describeRule(rule)}` : undefined
        }
        onClick={() =>
          rule !== undefined && setResult(selectByRule(networkId, rule))
        }
      >
        {label}
      </Button>
      <ResultLine result={result} />
    </Box>
  )
}

export const FilterButton = ({
  label,
  rule,
  name,
}: {
  label: string
  rule: Rule | undefined
  name?: string
}): JSX.Element => {
  const streaming = useIsStreaming()
  const [result, setResult] = useState<ActionResult | null>(null)
  return (
    <Box>
      <Button
        size="small"
        variant="outlined"
        disabled={streaming || rule === undefined}
        data-testid="explore-filter-button"
        title={
          rule !== undefined
            ? `New FILTER tab filter: ${describeRule(rule)}`
            : undefined
        }
        onClick={() =>
          rule !== undefined &&
          setResult(createFilterFromRule(rule, name ?? ''))
        }
      >
        {label}
      </Button>
      <ResultLine result={result} />
    </Box>
  )
}

/**
 * Maps a column onto a visual property, after the user confirms what will
 * change. Changing the style is the one data-changing action, so a click on
 * generated UI never does it alone; it is undoable afterwards.
 */
export const StyleButton = ({
  label,
  target,
  column,
  kind,
}: {
  label: string
  target: StyleTarget
  column: string
  kind: StyleKind
}): JSX.Element => {
  const networkId = useCurrentNetworkId()
  const streaming = useIsStreaming()
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<ActionResult | null>(null)
  const change = open
    ? describeStyleChange(networkId, target, column, kind)
    : null
  return (
    <Box>
      <Button
        size="small"
        variant="outlined"
        disabled={streaming}
        data-testid="explore-style-button"
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
      <ResultLine result={result} />
      <CyDialog open={open} data-testid="explore-style-dialog">
        <DialogTitle>Change the style?</DialogTitle>
        <DialogContent>
          {change?.lines.map((line) => (
            <Typography key={line} variant="body2">
              {line}
            </Typography>
          ))}
          {change !== null && change.replaces.length > 0 && (
            <Alert severity="warning" sx={{ mt: 1 }}>
              This replaces the current mapping of{' '}
              {change.replaces.join(' and ')}.
            </Alert>
          )}
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: 'block', mt: 1 }}
          >
            You can undo this with Edit &gt; Undo.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button
            data-testid="explore-style-cancel"
            onClick={() => setOpen(false)}
          >
            Cancel
          </Button>
          <Button
            variant="contained"
            data-testid="explore-style-confirm"
            onClick={() => {
              setOpen(false)
              setResult(applyStyleMapping(networkId, target, column, kind))
            }}
          >
            Apply
          </Button>
        </DialogActions>
      </CyDialog>
    </Box>
  )
}
