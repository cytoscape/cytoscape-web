import { Box, Typography } from '@mui/material'
import * as React from 'react'

import { ChartLabels } from '../../../../../models/VisualStyleModel/impl/customGraphics/chartSvg'
import { CustomGraphicsNameType } from '../../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import {
  PieChartPropertiesType,
  RingChartPropertiesType,
} from '../../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { PieChartRender as PieChartRenderComponent } from '../PieChartRender'
import { RingChartRender as RingChartRenderComponent } from '../RingChartRender'
import {
  CustomGraphicKind,
  KIND_INFO,
  kindCategory,
  previewSvgUrl,
} from '../utils/kinds'

interface CustomGraphicPreviewProps {
  kind: CustomGraphicKind
  properties: Record<string, any>
  /**
   * The data series a bar, box, heat map or line chart draws. Sample values
   * when omitted.
   */
  series?: readonly (readonly number[])[]
  /** Item and domain label lists read from node columns. */
  labels?: ChartLabels
  size?: number
  showLabels?: boolean
  sticky?: boolean
  useGrayColors?: boolean
  showIndices?: boolean
}

export const CustomGraphicPreview: React.FC<CustomGraphicPreviewProps> = ({
  kind,
  properties,
  series,
  labels,
  size = 80,
  showLabels = false,
  sticky = false,
  useGrayColors = false,
  showIndices = false,
}) => {
  const [imageError, setImageError] = React.useState(false)

  const category = kindCategory(kind)
  const imageUrl: string | null =
    category === 'image' && typeof properties.url === 'string'
      ? properties.url
      : null
  const dataColumns: string[] =
    category === 'chart' && Array.isArray(properties.cy_dataColumns)
      ? properties.cy_dataColumns
      : []

  // Reset error state when URL changes
  React.useEffect(() => {
    setImageError(false)
  }, [imageUrl])

  // Values stored in the graphic (`cy_values`), drawn when no column is set
  const hasInlineValues =
    category === 'chart' &&
    dataColumns.length === 0 &&
    Array.isArray(properties.cy_values) &&
    properties.cy_values.length > 0

  const hasData =
    category === 'image'
      ? (imageUrl ?? '').trim().length > 0
      : category === 'chart'
        ? dataColumns.length > 0 || hasInlineValues
        : true

  // Create modified properties with gray colors if needed
  const modifiedProperties = React.useMemo(() => {
    if (!useGrayColors || category !== 'chart') return properties
    const grayColor = '#CCCCCC' as const
    const columns: unknown[] = Array.isArray(properties.cy_dataColumns)
      ? properties.cy_dataColumns
      : []
    return {
      ...properties,
      cy_colors: columns.map(() => grayColor),
    }
  }, [properties, useGrayColors, category])

  // The pie and ring components read columns; inline values draw as SVG
  const isPie = kind === CustomGraphicsNameType.PieChart && !hasInlineValues
  const isRing = kind === CustomGraphicsNameType.RingChart && !hasInlineValues
  const svgUrl =
    hasData && category !== 'image' && !isPie && !isRing
      ? previewSvgUrl(kind, modifiedProperties, size, series, labels)
      : undefined

  const graphic =
    category === 'image' ? (
      imageError ? (
        <Typography variant="body2" color="error">
          Failed to load image
        </Typography>
      ) : (
        <img
          src={imageUrl ?? ''}
          alt="Custom Graphic Preview"
          onError={() => setImageError(true)}
          style={{
            maxWidth: '100%',
            maxHeight: size,
            objectFit: 'contain',
          }}
        />
      )
    ) : isPie ? (
      <PieChartRenderComponent
        properties={modifiedProperties as PieChartPropertiesType}
        size={size}
        showLabels={showLabels && !showIndices}
        showIndices={showIndices}
      />
    ) : isRing ? (
      <RingChartRenderComponent
        properties={modifiedProperties as RingChartPropertiesType}
        size={size}
        showLabels={showLabels && !showIndices}
        showIndices={showIndices}
      />
    ) : svgUrl !== undefined ? (
      <img
        data-testid="custom-graphic-preview-svg"
        src={svgUrl}
        alt={`${KIND_INFO[kind].label} preview`}
        width={size}
        height={size}
        style={{ border: '1px solid rgba(0,0,0,0.12)' }}
      />
    ) : (
      <Typography variant="body2" color="text.secondary">
        Nothing to draw yet
      </Typography>
    )

  const previewBox = (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 1.5,
      }}
    >
      {hasData ? (
        <>
          <Box
            sx={{
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              minHeight: size + 40,
            }}
          >
            {graphic}
          </Box>
          {showLabels && !showIndices && category === 'chart' && (
            <Typography variant="caption" color="text.secondary">
              {KIND_INFO[kind].label} • {dataColumns.length} column
              {dataColumns.length !== 1 ? 's' : ''}
            </Typography>
          )}
          {showIndices && dataColumns.length > 0 && (
            <Box sx={{ mt: 2, width: '100%', maxWidth: 280 }}>
              <Box
                component="ul"
                sx={{
                  listStyle: 'none',
                  padding: 0,
                  margin: 0,
                  textAlign: 'left',
                }}
              >
                {dataColumns.map((col, index) => (
                  <Box
                    key={index}
                    component="li"
                    sx={{
                      py: 0.5,
                      fontSize: '0.75rem',
                      color: 'text.secondary',
                    }}
                  >
                    <Typography variant="caption" color="text.secondary">
                      {index + 1}. {col}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </Box>
          )}
        </>
      ) : (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: size + 40,
            color: 'text.secondary',
          }}
        >
          <Typography variant="body2" color="text.secondary">
            {category === 'image'
              ? 'Enter a URL to see preview'
              : 'Add attributes to see preview'}
          </Typography>
        </Box>
      )}
    </Box>
  )

  if (sticky) {
    return (
      <Box
        sx={{
          position: 'sticky',
          top: 0,
          zIndex: 10,
          bgcolor: 'background.paper',
          borderBottom: 1,
          borderColor: 'divider',
          pb: 2,
          mb: 2,
        }}
      >
        {previewBox}
      </Box>
    )
  }

  return previewBox
}
