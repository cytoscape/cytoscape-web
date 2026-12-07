import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import SettingsIcon from '@mui/icons-material/Settings'
import {
  Alert,
  Box,
  Button,
  Chip,
  MenuItem,
  Paper,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material'
import { useMemo, useState } from 'react'

import { useTableStore } from '../../../data/hooks/stores/TableStore'
import { useWorkspaceStore } from '../../../data/hooks/stores/WorkspaceStore'
import { LLMQueryOptionsDialog } from '../../LLMQuery/components/LLMQueryOptionsDialog'
import { isLLMConfigured, selectApiKey } from '../../LLMQuery/model/LLMProvider'
import { useLLMQueryStore } from '../../LLMQuery/store'
import { useHydrateLLMQueryOptions } from '../../LLMQuery/store/useHydrateLLMQueryOptions'
import type { TableKind } from '../model/exploreTypes'
import {
  buildPresetProgram,
  CHART_PRESETS,
  columnFitsSlot,
  getPreset,
  missingSlots,
  type PresetId,
} from '../model/presets'
import { MAX_REQUEST_LENGTH } from '../model/prompt'
import { summarizeTable } from '../model/tableSchema'
import { type ExploreItem, useExploreStore } from '../store/exploreStore'
import { ExploreResultCard } from './ExploreResultCard'
import { generateFromPreset, generateWithLLM } from './generate'

const NO_ITEMS: ExploreItem[] = []

/**
 * The Explore tab: build a chart from a preset, or describe what you want,
 * and get interactive UI linked to the network.
 */
export const ExplorePanel = (): JSX.Element => {
  useHydrateLLMQueryOptions()
  const networkId = useWorkspaceStore((s) => s.workspace.currentNetworkId)
  const tables = useTableStore((s) => s.tables[networkId])
  const items = useExploreStore((s) => s.items[networkId] ?? NO_ITEMS)
  const draft = useExploreStore((s) => s.draft)
  const setDraft = useExploreStore((s) => s.setDraft)
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // LLM settings: the ones the LLM Query options dialog saved
  const optionsHydrated = useLLMQueryStore((s) => s.optionsHydrated)
  const provider = useLLMQueryStore((s) => s.LLMProvider)
  const baseUrl = useLLMQueryStore((s) => s.LLMBaseUrl)
  const model = useLLMQueryStore((s) => s.LLMModel)
  const openAiKey = useLLMQueryStore((s) => s.LLMApiKey)
  const customKey = useLLMQueryStore((s) => s.LLMCustomApiKey)
  const apiKey = selectApiKey(provider, { openAiKey, customKey })
  const llmReady = optionsHydrated && isLLMConfigured(provider, apiKey, baseUrl)

  const table = draft.table === 'node' ? tables?.nodeTable : tables?.edgeTable
  const summary = useMemo(
    () =>
      table !== undefined ? summarizeTable(table, draft.table) : undefined,
    [table, draft.table],
  )
  const preset = getPreset(draft.preset)
  const missing = missingSlots(preset, draft.columns)

  if (tables === undefined || summary === undefined) {
    return (
      <Box sx={{ p: 2 }} data-testid="explore-panel">
        <Typography variant="body2" color="text.secondary">
          Load a network to explore its tables.
        </Typography>
      </Box>
    )
  }

  const createChart = (): void => {
    setError(null)
    try {
      if (draft.extra.trim() === '') {
        generateFromPreset(networkId, draft.preset, draft.table, draft.columns)
      } else {
        const start = buildPresetProgram(
          draft.preset,
          draft.table,
          draft.columns,
          summary,
        )
        generateWithLLM(
          networkId,
          draft.extra,
          { apiKey, baseUrl, model },
          start,
          preset.label,
        )
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const ask = (): void => {
    setError(null)
    generateWithLLM(networkId, draft.ask, { apiKey, baseUrl, model })
    setDraft({ ask: '' })
  }

  const needsLLM = draft.extra.trim() !== ''

  return (
    <Box
      data-testid="explore-panel"
      sx={{
        height: '100%',
        overflowY: 'auto',
        p: 1.5,
        boxSizing: 'border-box',
      }}
    >
      <Stack spacing={1.5}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ flexGrow: 1 }}
          >
            Charts and tools generated from this network's tables. Experimental.
          </Typography>
          <Tooltip
            title={
              llmReady
                ? `Requests go to ${provider === 'openai' ? 'OpenAI' : baseUrl} (${model}). Only column names and summary statistics are sent, never cell values.`
                : 'Set up an LLM to describe charts in your own words'
            }
          >
            <Chip
              size="small"
              icon={<SettingsIcon />}
              label={llmReady ? model : 'LLM not set up'}
              color={llmReady ? 'default' : 'warning'}
              variant="outlined"
              onClick={() => setOptionsOpen(true)}
              data-testid="explore-llm-settings"
            />
          </Tooltip>
        </Box>

        {/* (a) Pick a table, a chart type and columns */}
        <Paper variant="outlined" sx={{ p: 1.5 }} data-testid="explore-builder">
          <Stack spacing={1.25}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Typography variant="subtitle2" sx={{ flexGrow: 1 }}>
                Chart from columns
              </Typography>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={draft.table}
                onChange={(_, v: TableKind | null) => {
                  if (v !== null) setDraft({ table: v, columns: {} })
                }}
              >
                <ToggleButton value="node" data-testid="explore-table-node">
                  Nodes
                </ToggleButton>
                <ToggleButton value="edge" data-testid="explore-table-edge">
                  Edges
                </ToggleButton>
              </ToggleButtonGroup>
            </Box>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
              {CHART_PRESETS.map((p) => (
                <Chip
                  key={p.id}
                  label={p.label}
                  size="small"
                  color={p.id === draft.preset ? 'primary' : 'default'}
                  variant={p.id === draft.preset ? 'filled' : 'outlined'}
                  onClick={() =>
                    setDraft({ preset: p.id as PresetId, columns: {} })
                  }
                  data-testid={`explore-preset-${p.id}`}
                />
              ))}
            </Box>
            <Typography variant="caption" color="text.secondary">
              {preset.description}
            </Typography>
            {preset.slots.map((slot) => {
              const options = summary.columns.filter((c) =>
                columnFitsSlot(c, slot.kind),
              )
              return (
                <TextField
                  key={slot.key}
                  select
                  size="small"
                  label={
                    slot.optional === true
                      ? `${slot.label} (optional)`
                      : slot.label
                  }
                  value={draft.columns[slot.key] ?? ''}
                  onChange={(e) =>
                    setDraft({
                      columns: { ...draft.columns, [slot.key]: e.target.value },
                    })
                  }
                  helperText={
                    options.length === 0
                      ? `No suitable ${draft.table} column`
                      : undefined
                  }
                  inputProps={{ 'data-testid': `explore-slot-${slot.key}` }}
                  SelectProps={{
                    MenuProps: { PaperProps: { sx: { maxHeight: 320 } } },
                  }}
                >
                  {slot.optional === true && (
                    <MenuItem value="">
                      <em>None</em>
                    </MenuItem>
                  )}
                  {options.map((c) => (
                    <MenuItem key={c.name} value={c.name}>
                      {c.name}
                      <Typography
                        component="span"
                        variant="caption"
                        color="text.secondary"
                        sx={{ ml: 1 }}
                      >
                        {c.type}
                      </Typography>
                    </MenuItem>
                  ))}
                </TextField>
              )
            })}
            <TextField
              size="small"
              multiline
              minRows={1}
              maxRows={4}
              label="Extra requirements (optional, uses the LLM)"
              placeholder="e.g. log scale, highlight genes above 2, add a button to color nodes"
              value={draft.extra}
              onChange={(e) =>
                setDraft({ extra: e.target.value.slice(0, MAX_REQUEST_LENGTH) })
              }
              inputProps={{ 'data-testid': 'explore-extra' }}
            />
            <Box>
              <Button
                variant="contained"
                size="small"
                startIcon={needsLLM ? <AutoAwesomeIcon /> : undefined}
                disabled={missing.length > 0 || (needsLLM && !llmReady)}
                onClick={createChart}
                data-testid="explore-create-chart"
              >
                {needsLLM ? 'Generate chart' : 'Create chart'}
              </Button>
              {missing.length > 0 && (
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ ml: 1 }}
                >
                  Choose {missing.join(', ').toLowerCase()}
                </Typography>
              )}
            </Box>
          </Stack>
        </Paper>

        {/* (b) Describe it */}
        <Paper variant="outlined" sx={{ p: 1.5 }} data-testid="explore-ask">
          <Stack spacing={1}>
            <Typography variant="subtitle2">Describe what you want</Typography>
            <TextField
              size="small"
              multiline
              minRows={2}
              maxRows={6}
              placeholder="e.g. Volcano plot of logFC vs FDR with cutoffs, and a button to select significant genes"
              value={draft.ask}
              onChange={(e) =>
                setDraft({ ask: e.target.value.slice(0, MAX_REQUEST_LENGTH) })
              }
              inputProps={{ 'data-testid': 'explore-ask-input' }}
            />
            <Box>
              <Button
                variant="contained"
                size="small"
                startIcon={<AutoAwesomeIcon />}
                disabled={!llmReady || draft.ask.trim() === ''}
                onClick={ask}
                data-testid="explore-ask-generate"
              >
                Generate
              </Button>
              {!llmReady && (
                <Button
                  size="small"
                  sx={{ ml: 1 }}
                  onClick={() => setOptionsOpen(true)}
                >
                  Set up an LLM…
                </Button>
              )}
            </Box>
          </Stack>
        </Paper>

        {error !== null && (
          <Alert severity="error" onClose={() => setError(null)}>
            {error}
          </Alert>
        )}

        {items.map((item) => (
          <ExploreResultCard key={item.id} item={item} />
        ))}
      </Stack>
      {/* Mounted only while open, so every opening starts from the saved options */}
      {optionsOpen && (
        <LLMQueryOptionsDialog open handleClose={() => setOptionsOpen(false)} />
      )}
    </Box>
  )
}
