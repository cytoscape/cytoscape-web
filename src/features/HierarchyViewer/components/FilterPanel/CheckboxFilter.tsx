import { Box, Checkbox, FormControlLabel, FormGroup } from '@mui/material'
import Tooltip from '@mui/material/Tooltip'
import { ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useWindowedRows } from '@/components/virtual/useWindowedRows'

import { isWorkspaceFilterShown } from '../../../../data/filter/applyWorkspaceFilter'
import { useFilterStore } from '../../../../data/hooks/stores/FilterStore'
import { useVisualStyleStore } from '../../../../data/hooks/stores/VisualStyleStore'
import {
  DiscreteFilterValue,
  Filter,
  FilterConfig,
  getBasicFilter,
  toDiscreteFilterValue,
} from '../../../../models/FilterModel'
import { DiscreteFilterDetails } from '../../../../models/FilterModel/DiscreteFilterDetails'
import { FilterUrlParams } from '../../../../models/FilterModel/FilterUrlParams'
import { IdType } from '../../../../models/IdType'
import { GraphObjectType } from '../../../../models/NetworkModel'
import { DiscreteRange } from '../../../../models/PropertyModel/DiscreteRange'
import { Table, ValueType } from '../../../../models/TableModel'
import {
  DiscreteMappingFunction,
  VisualPropertyValueType,
} from '../../../../models/VisualStyleModel'
import {
  EdgeVisualPropertyName,
  NodeVisualPropertyName,
} from '../../../../models/VisualStyleModel/VisualPropertyName'
import { VisibilityType } from '../../../../models/VisualStyleModel/VisualPropertyValue/VisibilityType'
import { formatValueText } from '../../utils/attributeValueDisplay'
import { getAllDiscreteValues } from '../../utils/filterUtil'
import { NoValueLabel } from '../PropertyPanel/AttributeValue'

// Fixed option row height in px: the 24px checkbox icon plus its 6px
// vertical padding. The windowing hook needs one height for every row.
const OPTION_ROW_HEIGHT = 36
// The option list scrolls on its own past this height, so a long list does
// not grow the whole panel
const OPTION_LIST_MAX_HEIGHT = 320

interface CheckboxFilterProps {
  // The network to be filtered
  targetNetworkId: IdType
  filterConfig: FilterConfig
  table: Table
  enableFilter: boolean
}

/**
 * Checkbox filter component for multiple or single selection.
 * Users can select multiple options if the selection mode is "multiple".
 *
 */
export const CheckboxFilter = ({
  targetNetworkId,
  filterConfig,
  table,
  enableFilter,
}: CheckboxFilterProps): JSX.Element => {
  // Updating URL by range
  const [searchParams] = useSearchParams()

  const setBypassMap = useVisualStyleStore((state) => state.setBypassMap)
  const deleteBypass = useVisualStyleStore((state) => state.deleteBypass)

  const visualStyleExists = useVisualStyleStore(
    (state) => state.visualStyles[targetNetworkId] !== undefined,
  )
  const { description, attributeName } = filterConfig
  const discreteFilterDetails = filterConfig.discreteFilterDetails ?? []
  const name2label = new Map<string, string>()
  discreteFilterDetails.forEach((details: DiscreteFilterDetails) => {
    name2label.set(details.criterion, details.description)
  })
  const updateRange = useFilterStore((state) => state.updateRange)
  // A FILTER tab filter applied in show mode owns the network's visibility
  // while this filter is off: removing "this filter's" bypass would show what
  // that filter hides
  const workspaceFilterShown: boolean = useFilterStore((state) =>
    isWorkspaceFilterShown(state.appliedWorkspaceFilters, targetNetworkId),
  )

  const [allOptions, setAllOptions] = useState<DiscreteFilterValue[]>([])

  // Check if all options are selected
  const currentSelectedOptions =
    filterConfig.range as DiscreteRange<DiscreteFilterValue>

  // The visual property the filter writes its bypass to
  const vpName =
    filterConfig.target === GraphObjectType.NODE
      ? NodeVisualPropertyName.NodeVisibility
      : EdgeVisualPropertyName.EdgeVisibility

  // Apply the filter to the table. Memoized so effects can depend on it:
  // its identity changes exactly when its inputs change — including
  // visualStyleExists, which re-applies the filter once a late-loading
  // visual style arrives (previously the mount-only apply ran before the
  // style existed and the filter never took effect).
  const applyFilter = useCallback(() => {
    if (!visualStyleExists) {
      return
    }

    // Current range stored in the config
    const discreteRange: DiscreteRange<DiscreteFilterValue> =
      filterConfig.range as DiscreteRange<DiscreteFilterValue>
    const basicFilter: Filter = getBasicFilter()
    basicFilter.applyDiscreteFilter(discreteRange, table, attributeName)

    const idsToFilter: IdType[] = []
    const idsToExclude: IdType[] = []

    const rangeSet = new Set<DiscreteFilterValue>(discreteRange.values)

    if (rangeSet.size === 0) {
      // No options checked - hide all items
      const visibilityBypassMap = new Map<IdType, VisibilityType>()
      const { rows } = table
      const ids = [...rows.keys()]
      ids.forEach((id) => {
        visibilityBypassMap.set(id, VisibilityType.None)
      })

      setBypassMap(targetNetworkId, vpName, visibilityBypassMap)
      return []
    }

    const { rows } = table
    const ids = [...rows.keys()]

    ids.forEach((id: string) => {
      const row = rows.get(id)
      // A missing value (null, no attribute, blank) matches the null option
      const value: DiscreteFilterValue = toDiscreteFilterValue(
        row?.[attributeName],
      )

      if (rangeSet.has(value)) {
        idsToFilter.push(id)
      } else {
        idsToExclude.push(id)
      }
    })

    const visibilityBypassMap = new Map<IdType, VisibilityType>()
    idsToFilter.forEach((id) => {
      visibilityBypassMap.set(id, VisibilityType.Element)
    })
    idsToExclude.forEach((id) => {
      visibilityBypassMap.set(id, VisibilityType.None)
    })

    setBypassMap(targetNetworkId, vpName, visibilityBypassMap)
  }, [
    visualStyleExists,
    filterConfig,
    table,
    attributeName,
    targetNetworkId,
    vpName,
    setBypassMap,
  ])

  // Remove the filter's visibility bypass so every element of the table is
  // shown again. This deliberately does not depend on what this instance
  // applied: the component remounts when the subsystem changes while the
  // network's bypass stays in the store, so a filter mounted disabled must
  // still clear what an earlier mount wrote.
  const removeFilter = useCallback(() => {
    if (!visualStyleExists) {
      return
    }
    deleteBypass(targetNetworkId, vpName, [...table.rows.keys()])
  }, [visualStyleExists, table, targetNetworkId, vpName, deleteBypass])

  useEffect(() => {
    setAllOptions(getAllDiscreteValues(table.rows, attributeName))
  }, [table, attributeName])

  /**
   * Pick the options that are selected and update the filter range
   *
   * @param value
   */
  const handleToggle = (value: DiscreteFilterValue) => {
    const discreteRange =
      filterConfig.range as DiscreteRange<DiscreteFilterValue>
    const currentSelection = discreteRange.values
    const currentIndex = currentSelection.indexOf(value)
    const newChecked = [...currentSelection]

    if (currentIndex === -1) {
      newChecked.push(value)
    } else {
      newChecked.splice(currentIndex, 1)
    }

    // setCheckedOptions(newChecked)
    updateRange(filterConfig.name, {
      values: newChecked,
    })

    // Update URL (only when the selection is not empty)
    updateUrl(newChecked)
  }

  const updateUrl = (checked: DiscreteFilterValue[]): void => {
    if (checked.length !== 0) {
      searchParams.set(FilterUrlParams.FILTER_RANGE, checked.join(',') || '')
      // setSearchParams(searchParams)
    } else {
      // Remove the entire parameter if the selection is empty
      searchParams.delete(FilterUrlParams.FILTER_RANGE)
      // setSearchParams(searchParams)
    }
  }
  /**
   * Select / unselect all options
   *
   * @param checked
   */
  const handleToggleAll = (checked: boolean): void => {
    if (checked) {
      // setCheckedOptions(options)
      updateRange(filterConfig.name, {
        values: allOptions,
      })
    } else {
      // setCheckedOptions([])
      updateRange(filterConfig.name, {
        values: [],
      })
    }

    updateUrl(checked ? allOptions : [])
  }

  /**
   * Apply the filter when it is enabled, the target network changes, the
   * selected range changes, or applyFilter's inputs (table, config, a
   * late-loading visual style) change. This also covers the initial apply
   * on mount. When disabled, remove the filter's bypass so the hidden
   * elements are shown again, unless a FILTER tab filter in show mode now
   * owns the visibility; the stored range is kept and reapplied once the
   * filter is enabled again.
   */
  useEffect(() => {
    if (enableFilter) {
      applyFilter()
    } else if (!workspaceFilterShown) {
      removeFilter()
    }
  }, [
    enableFilter,
    workspaceFilterShown,
    targetNetworkId,
    currentSelectedOptions.values,
    applyFilter,
    removeFilter,
  ])

  // One lookup structure per range, so checking each row is O(1)
  const selectedSet = useMemo(
    () => new Set<DiscreteFilterValue>(currentSelectedOptions.values),
    [currentSelectedOptions.values],
  )

  const { start, end, topSpacer, bottomSpacer, containerRef } = useWindowedRows(
    { count: allOptions.length, rowHeight: OPTION_ROW_HEIGHT },
  )

  const isAllSelected: boolean =
    allOptions.length > 0 &&
    currentSelectedOptions.values.length === allOptions.length

  const { visualMapping } = filterConfig
  let colorMap = new Map<ValueType, VisualPropertyValueType>()
  if (visualMapping !== undefined) {
    const mapping = visualMapping as DiscreteMappingFunction
    if (mapping !== undefined) {
      colorMap = mapping.vpValueMap
    }
  }
  return (
    <Tooltip title={description}>
      <FormGroup>
        <FormControlLabel
          sx={{
            m: 0,
            backgroundColor: (theme) => theme.palette.background.default,
          }}
          control={
            <Checkbox
              data-testid="checkbox-filter-select-all"
              disabled={!enableFilter}
              checked={isAllSelected}
              indeterminate={
                currentSelectedOptions.values.length > 0 && !isAllSelected
              }
              onChange={(e) => handleToggleAll(e.target.checked)}
            />
          }
          label={isAllSelected ? 'Deselect All' : 'Select All'}
        />
        <Box
          ref={containerRef}
          data-testid="checkbox-filter-options"
          sx={{
            maxHeight: OPTION_LIST_MAX_HEIGHT,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          {topSpacer > 0 && (
            <Box aria-hidden={true} sx={{ flexShrink: 0, height: topSpacer }} />
          )}
          {allOptions.slice(start, end).map((option: DiscreteFilterValue) => {
            const color: string | undefined =
              option === null ? undefined : (colorMap.get(option) as string)
            // Criteria in the filterWidgets aspect are strings, whatever the
            // column type. React renders nothing for a boolean, so the label
            // is always text; the null option (no value) gets a placeholder.
            const label: ReactNode =
              option === null ? (
                <NoValueLabel />
              ) : (
                (name2label.get(String(option)) ??
                formatValueText(option) ??
                '')
              )
            // The ellipsis can hide part of a long label; the native title
            // shows the full text on hover. The no-value option is short.
            const fullText: string | undefined =
              typeof label === 'string' && label !== '' ? label : undefined

            return (
              <FormControlLabel
                key={`${typeof option}:${String(option)}`}
                sx={{
                  m: 0,
                  flexShrink: 0,
                  height: OPTION_ROW_HEIGHT,
                  minWidth: 0,
                  '& .MuiFormControlLabel-label': {
                    minWidth: 0,
                    overflow: 'hidden',
                  },
                }}
                control={
                  <Checkbox
                    data-testid={
                      option === null
                        ? 'checkbox-filter-option-no-value'
                        : `checkbox-filter-option-${String(option)}`
                    }
                    disabled={!enableFilter}
                    checked={selectedSet.has(option)}
                    onChange={() => handleToggle(option)}
                    sx={{ py: 0.75 }}
                  />
                }
                label={
                  <Box sx={{ display: 'flex', alignItems: 'center' }}>
                    <Box
                      sx={{
                        flexShrink: 0,
                        width: '1em',
                        height: '1em',
                        backgroundColor: color ?? 'transparent',
                        border: (theme) =>
                          `1px solid ${theme.palette.text.secondary}`,
                        opacity: enableFilter ? 1.0 : 0.2,
                        borderRadius: '50%',
                        mr: 0.5,
                      }}
                    />
                    <Box
                      component="span"
                      title={fullText}
                      sx={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {label}
                    </Box>
                  </Box>
                }
              />
            )
          })}
          {bottomSpacer > 0 && (
            <Box
              aria-hidden={true}
              sx={{ flexShrink: 0, height: bottomSpacer }}
            />
          )}
        </Box>
      </FormGroup>
    </Tooltip>
  )
}
