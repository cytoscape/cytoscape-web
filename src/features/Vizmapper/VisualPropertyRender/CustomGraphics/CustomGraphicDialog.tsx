import CheckIcon from '@mui/icons-material/Check'
import DeleteIcon from '@mui/icons-material/Delete'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import GradientIcon from '@mui/icons-material/Gradient'
import ImageIcon from '@mui/icons-material/Image'
import KeyboardArrowLeftIcon from '@mui/icons-material/KeyboardArrowLeft'
import KeyboardArrowRightIcon from '@mui/icons-material/KeyboardArrowRight'
import ListAltIcon from '@mui/icons-material/ListAlt'
import PaletteIcon from '@mui/icons-material/Palette'
import PieChartIcon from '@mui/icons-material/PieChart'
import SettingsIcon from '@mui/icons-material/Settings'
import type { SvgIconComponent } from '@mui/icons-material'
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  Step,
  StepLabel,
  Stepper,
  Typography,
} from '@mui/material'
import * as React from 'react'

import { CyDialog } from '@/components/CyDialog'

import { IdType } from '../../../../models/IdType'
import { AttributeName } from '../../../../models/TableModel/AttributeName'
import { CustomGraphicsType } from '../../../../models/VisualStyleModel'
import { ColorType } from '../../../../models/VisualStyleModel/VisualPropertyValue/ColorType'
import { CustomGraphicsNameType } from '../../../../models/VisualStyleModel/VisualPropertyValue/CustomGraphicsType'
import { KindCards } from './components/KindCards'
import { AttributesForm } from './Forms/AttributesForm'
import { ColorsForm } from './Forms/ColorsForm'
import { GradientForm } from './Forms/GradientForm'
import { ImageForm } from './Forms/ImageForm'
import { PropertiesForm } from './Forms/PropertiesForm'
import { ScaleColorsForm } from './Forms/ScaleColorsForm'
import { useCustomGraphicState } from './hooks/useCustomGraphicState'
import {
  AUTHORABLE_CUSTOM_GRAPHIC_KINDS,
  CHART_CONSTANTS,
  COLORS,
  DESKTOP_IMAGE_ADVISORY,
} from './utils/constants'
import {
  CustomGraphicKind,
  CustomGraphicKindCategory,
  kindCategory,
  takesListColumns,
  usesColorScale,
} from './utils/kinds'
import { CustomGraphicPreview } from './WizardSteps/CustomGraphicPreview'

/** Props for the custom graphics dialog */
interface CustomGraphicDialogProps {
  open: boolean
  initialValue: CustomGraphicsType | null
  currentNetworkId: IdType
  onCancel: () => void
  onConfirm: (value: CustomGraphicsType) => void
}

/** One group of settings: a wizard step for a new graphic, an accordion for an existing one. */
type Section = 'attributes' | 'colors' | 'properties' | 'gradient' | 'image'

const SECTIONS: Readonly<Record<CustomGraphicKindCategory, Section[]>> = {
  chart: ['attributes', 'colors', 'properties'],
  gradient: ['gradient'],
  image: ['image'],
}

const SECTION_INFO: Readonly<
  Record<
    Section,
    { step: string; wizardTitle: string; title: string; Icon: SvgIconComponent }
  >
> = {
  attributes: {
    step: 'Attributes',
    wizardTitle: 'Select Attributes',
    title: 'Attributes',
    Icon: ListAltIcon,
  },
  colors: {
    step: 'Colors',
    wizardTitle: 'Choose Colors',
    title: 'Colors',
    Icon: PaletteIcon,
  },
  properties: {
    step: 'Properties',
    wizardTitle: 'Chart Properties',
    title: 'Chart Properties',
    Icon: SettingsIcon,
  },
  gradient: {
    step: 'Gradient',
    wizardTitle: 'Gradient',
    title: 'Gradient',
    Icon: GradientIcon,
  },
  image: {
    step: 'Image URL',
    wizardTitle: 'Image URL',
    title: 'Image URL',
    Icon: ImageIcon,
  },
}

const ATTRIBUTES_HINT = `Select up to ${CHART_CONSTANTS.MAX_SLICES} numeric attributes. Use the arrow buttons to move items between lists. The order in Selected Attributes sets their order in the chart.`

const NO_NUMERIC_COLUMNS_WARNING =
  'This network has no numeric column in the node table. Charts need numeric data; gradients and images do not.'

const ONLY_LIST_COLUMNS_NOTICE =
  'The numeric columns in the node table are all lists. Pie and donut charts need a column with one number per node; bar, box, heat map and line charts can draw lists.'

const INLINE_VALUES_COLORS_HINT =
  'This chart draws values stored in the graphic, not node attributes. Its colors are kept. Add attributes to choose a color per attribute.'

const SectionHeading: React.FC<{
  Icon: SvgIconComponent
  title: string
  variant: 'h6' | 'subtitle1'
}> = ({ Icon, title, variant }) => (
  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
    <Icon color="primary" />
    <Typography variant={variant} sx={{ fontWeight: 600 }}>
      {title}
    </Typography>
  </Box>
)

const PreviewHint: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <Box
    sx={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 200,
      textAlign: 'center',
      px: 2,
    }}
  >
    <Typography variant="body2" color="text.secondary">
      {children}
    </Typography>
  </Box>
)

/**
 * The Custom Graphics dialog. A new graphic is authored through a wizard:
 * the graphic type, then one step per group of settings. An existing graphic
 * opens with every group in an accordion. Both show a live preview.
 *
 * It authors pie, donut, bar, box, heat map and line charts, linear and
 * radial gradients, and images. A property the dialog has no control for is
 * written back unchanged.
 */
export const CustomGraphicDialog: React.FC<CustomGraphicDialogProps> = ({
  open,
  initialValue,
  currentNetworkId,
  onCancel,
  onConfirm,
}) => {
  const {
    kind,
    selectKind,
    currentProps,
    hasNumericProperties,
    hasScalarNumericProperties,
    kindHasData,
    unknownClass,
    kindPicked,
    hasChartData,
    isComplete,
    previewSeries,
    previewLabels,
    labelColumns,
    buildValue,
    updateProperties,
    handleRemoveCharts,
    handleAttributesAndColorsUpdate,
    handleImageUrlUpdate,
  } = useCustomGraphicState({ open, initialValue })

  const category = kindCategory(kind)
  const sections = SECTIONS[category]
  const steps = ['Graphic Type', ...sections.map((s) => SECTION_INFO[s].step)]

  // Wizard step state. Step 0 is the graphic type; step n is sections[n - 1].
  const [activeStep, setActiveStep] = React.useState(0)
  const activeSection: Section | undefined = sections[activeStep - 1]

  // Determine if this is a new chart or editing existing
  const isNewChart =
    !initialValue || initialValue.name === CustomGraphicsNameType.None

  const dataColumns: AttributeName[] =
    category === 'chart' ? (currentProps.cy_dataColumns ?? []) : []
  const colors: ColorType[] =
    category === 'chart' ? (currentProps.cy_colors ?? []) : []
  const colorScheme: string =
    category === 'chart' ? (currentProps.cy_colorScheme ?? '') : ''
  const colorScale = usesColorScale(kind, currentProps)
  const hasColumns = dataColumns.length > 0
  // A class the dialog does not author has no kind until the user picks one.
  const awaitingKind = unknownClass !== undefined && !kindPicked

  // Reset step when dialog opens/closes
  React.useEffect(() => {
    if (open) {
      setActiveStep(0)
    }
  }, [open])

  // Reset step to 0 when kind changes to prevent out-of-bounds step index
  React.useEffect(() => {
    setActiveStep(0)
  }, [kind])

  // A chart with one colour per column and no palette starts the Colors step
  // gray, so the user sees which colours are still to be chosen.
  const grayColorsIfUnset = () => {
    if (colorScale || !hasColumns || colorScheme) return
    handleAttributesAndColorsUpdate(
      dataColumns,
      dataColumns.map(() => COLORS.DEFAULT),
      '',
    )
  }

  // Backup for entering the Colors step by going back from Properties.
  const prevSectionRef = React.useRef<Section | undefined>(undefined)
  React.useEffect(() => {
    if (
      activeSection === 'colors' &&
      prevSectionRef.current !== 'colors' &&
      !colorScale &&
      hasColumns &&
      !colorScheme &&
      (colors.length !== dataColumns.length ||
        colors.some((color) => color !== COLORS.DEFAULT))
    ) {
      grayColorsIfUnset()
    }
    prevSectionRef.current = activeSection
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs only on entering the Colors step; prevSectionRef guards re-runs
  }, [activeSection, dataColumns.length, colorScheme])

  // Handler to remove graphics and reset to defaults
  const handleRemoveChartsClick = () => {
    const defaultGraphics = handleRemoveCharts()
    onConfirm(defaultGraphics)
  }

  // Validation for each step
  const isStepValid = (step: number): boolean => {
    if (step === 0) {
      return kindHasData(kind)
    }
    return step < steps.length && isComplete
  }

  // Navigation handlers
  const handleNext = () => {
    if (!isStepValid(activeStep)) return
    const nextStep = Math.min(activeStep + 1, steps.length - 1)
    if (sections[nextStep - 1] === 'colors') {
      // Synchronously, before the step changes, to prevent flicker
      grayColorsIfUnset()
    }
    setActiveStep(nextStep)
  }

  const handleBack = () => {
    setActiveStep((prevStep) => Math.max(prevStep - 1, 0))
  }

  const handleConfirm = () => {
    if (!isComplete) return
    onConfirm(buildValue())
  }

  // AttributesForm proposes one colour per column. A colour scale keeps its
  // own up / zero / down colours instead.
  const handleAttributesUpdate = (
    nextColumns: AttributeName[],
    nextColors: ColorType[],
  ) => {
    handleAttributesAndColorsUpdate(
      nextColumns,
      colorScale ? colors : nextColors,
      colorScheme,
    )
  }

  const kindCards = (dense: boolean) => (
    <KindCards
      kinds={AUTHORABLE_CUSTOM_GRAPHIC_KINDS}
      selectedKind={awaitingKind ? undefined : kind}
      onSelect={selectKind}
      dense={dense}
      // An existing chart stays editable even when the table has no column
      // the kind can draw.
      isDisabled={(k: CustomGraphicKind) => isNewChart && !kindHasData(k)}
    />
  )

  const addAttributesFirst = (wizard: boolean) => (
    <Alert severity="info" sx={{ mb: 3 }}>
      <Typography variant="body2">
        {wizard
          ? 'Please go back and add attributes first.'
          : 'Please add attributes first.'}
      </Typography>
    </Alert>
  )

  const renderSection = (section: Section, wizard: boolean) => {
    switch (section) {
      case 'image':
        return (
          <>
            <Alert severity="warning" sx={{ mb: 3 }}>
              <Typography variant="body2">{DESKTOP_IMAGE_ADVISORY}</Typography>
            </Alert>
            <ImageForm
              url={typeof currentProps.url === 'string' ? currentProps.url : ''}
              onUpdate={handleImageUrlUpdate}
            />
          </>
        )
      case 'gradient':
        return (
          <GradientForm
            kind={kind}
            properties={currentProps}
            onChange={updateProperties}
          />
        )
      case 'attributes':
        return (
          <>
            {(wizard || !hasColumns) && (
              <Alert severity="info" sx={{ mb: wizard ? 3 : 2 }}>
                <Typography variant="body2">{ATTRIBUTES_HINT}</Typography>
              </Alert>
            )}
            <AttributesForm
              dataColumns={dataColumns}
              colors={colors}
              colorScheme={colorScheme}
              currentNetworkId={currentNetworkId}
              onUpdate={handleAttributesUpdate}
              hideGuidance={!wizard}
              includeLists={takesListColumns(kind)}
            />
          </>
        )
      case 'colors':
        if (colorScale) {
          return (
            <ScaleColorsForm
              colors={colors}
              onUpdate={(next) =>
                handleAttributesAndColorsUpdate(dataColumns, next, 'CUSTOM')
              }
            />
          )
        }
        return hasColumns ? (
          <ColorsForm
            dataColumns={dataColumns}
            colors={colors}
            colorScheme={colorScheme}
            currentNetworkId={currentNetworkId}
            onUpdate={handleAttributesAndColorsUpdate}
            includeLists={takesListColumns(kind)}
          />
        ) : hasChartData ? (
          <Alert severity="info" sx={{ mb: 3 }}>
            <Typography variant="body2">{INLINE_VALUES_COLORS_HINT}</Typography>
          </Alert>
        ) : (
          addAttributesFirst(wizard)
        )
      case 'properties':
        // Inline `cy_values` are chart data too.
        return hasChartData ? (
          <PropertiesForm
            kind={kind}
            properties={currentProps}
            labelColumns={labelColumns}
            onChange={updateProperties}
          />
        ) : (
          addAttributesFirst(wizard)
        )
    }
  }

  const preview = (wizard: boolean) => (
    <CustomGraphicPreview
      kind={kind}
      properties={currentProps}
      series={previewSeries}
      labels={previewLabels}
      size={200}
      showLabels={false}
      useGrayColors={
        wizard &&
        category === 'chart' &&
        !colorScale &&
        (activeSection === 'attributes' ||
          (activeSection === 'colors' &&
            !colorScheme &&
            (colors.length === 0 ||
              colors.some((color) => color !== COLORS.DEFAULT))))
      }
      showIndices={true}
    />
  )

  const previewColumn = (content: React.ReactNode) => (
    <Box
      sx={{
        flex: '1 1 40%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        p: 3,
        bgcolor: 'background.default',
      }}
    >
      <Box
        sx={{
          width: '100%',
          maxWidth: 300,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
        }}
      >
        <Typography
          variant="subtitle2"
          sx={{ mb: 2, fontWeight: 600, color: 'text.secondary' }}
        >
          Preview
        </Typography>
        {content}
      </Box>
    </Box>
  )

  const confirmTitle = isComplete
    ? 'Save chart configuration'
    : 'Complete all required fields to confirm'

  return (
    <CyDialog open={open} maxWidth="lg" fullWidth>
      <DialogTitle
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          pb: 1,
        }}
      >
        <Typography variant="h6">Custom Graphics</Typography>
        <Button
          size="small"
          variant="outlined"
          color="error"
          startIcon={<DeleteIcon />}
          onClick={handleRemoveChartsClick}
          disabled={isNewChart}
        >
          Remove custom graphic
        </Button>
      </DialogTitle>

      <DialogContent dividers sx={{ p: 0 }}>
        <Box sx={{ display: 'flex', gap: 0, height: '100%', minHeight: 500 }}>
          {/* Left column: the wizard steps, or every section at once */}
          <Box
            sx={{
              flex: '1 1 60%',
              overflowY: 'auto',
              borderRight: 1,
              borderColor: 'divider',
            }}
          >
            {isNewChart ? (
              <>
                <Box
                  sx={{ p: 3, pb: 2, borderBottom: 1, borderColor: 'divider' }}
                >
                  <Stepper activeStep={activeStep} alternativeLabel>
                    {steps.map((label) => (
                      <Step key={label}>
                        <StepLabel>{label}</StepLabel>
                      </Step>
                    ))}
                  </Stepper>
                </Box>
                <Box sx={{ p: 3 }}>
                  {activeStep === 0 && (
                    <Box>
                      <Box sx={{ mb: 3 }}>
                        <SectionHeading
                          Icon={PieChartIcon}
                          title="Choose Graphic Type"
                          variant="h6"
                        />
                      </Box>
                      {!hasNumericProperties && (
                        <Alert severity="warning" sx={{ mb: 3 }}>
                          <Typography variant="body2">
                            {NO_NUMERIC_COLUMNS_WARNING}
                          </Typography>
                        </Alert>
                      )}
                      {hasNumericProperties && !hasScalarNumericProperties && (
                        <Alert
                          severity="info"
                          sx={{ mb: 3 }}
                          data-testid="custom-graphic-only-list-columns"
                        >
                          <Typography variant="body2">
                            {ONLY_LIST_COLUMNS_NOTICE}
                          </Typography>
                        </Alert>
                      )}
                      {kindCards(false)}
                    </Box>
                  )}
                  {activeSection !== undefined && (
                    <Box>
                      <Box sx={{ mb: 3 }}>
                        <SectionHeading
                          Icon={SECTION_INFO[activeSection].Icon}
                          title={SECTION_INFO[activeSection].wizardTitle}
                          variant="h6"
                        />
                      </Box>
                      {renderSection(activeSection, true)}
                    </Box>
                  )}
                </Box>
              </>
            ) : (
              <Box sx={{ p: 3 }}>
                {unknownClass !== undefined && (
                  <Alert
                    severity="info"
                    sx={{ mb: 2 }}
                    data-testid="custom-graphic-unknown-class"
                  >
                    <Typography variant="body2">
                      This graphic ({unknownClass}) was made by another app. It
                      is kept unchanged unless you pick a graphic type to
                      replace it.
                    </Typography>
                  </Alert>
                )}
                <Accordion defaultExpanded={unknownClass !== undefined}>
                  <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                    <SectionHeading
                      Icon={PieChartIcon}
                      title="Graphic Type"
                      variant="subtitle1"
                    />
                  </AccordionSummary>
                  <AccordionDetails>{kindCards(true)}</AccordionDetails>
                </Accordion>
                {(awaitingKind ? [] : sections).map((section) => (
                  <Accordion key={section}>
                    <AccordionSummary
                      expandIcon={<ExpandMoreIcon />}
                      data-testid={`custom-graphic-section-${section}`}
                    >
                      <SectionHeading
                        Icon={SECTION_INFO[section].Icon}
                        title={SECTION_INFO[section].title}
                        variant="subtitle1"
                      />
                    </AccordionSummary>
                    <AccordionDetails>
                      {renderSection(section, false)}
                    </AccordionDetails>
                  </Accordion>
                ))}
              </Box>
            )}
          </Box>

          {/* Right column: preview */}
          {previewColumn(
            isNewChart ? (
              activeStep === 0 ? (
                <PreviewHint>
                  The custom graphic will be previewed as you customize it
                </PreviewHint>
              ) : (
                <>
                  {preview(true)}
                  {category === 'chart' &&
                    !hasColumns &&
                    activeSection !== 'attributes' && (
                      <Alert severity="info" sx={{ mt: 3, width: '100%' }}>
                        Add at least one attribute to create a chart
                      </Alert>
                    )}
                </>
              )
            ) : awaitingKind ? (
              <PreviewHint>
                Pick a graphic type to replace this graphic
              </PreviewHint>
            ) : category === 'chart' && !hasChartData ? (
              <PreviewHint>Add attributes to see preview</PreviewHint>
            ) : category === 'image' && !isComplete ? (
              <PreviewHint>Add an Image URL to see preview</PreviewHint>
            ) : (
              preview(false)
            ),
          )}
        </Box>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button variant="outlined" onClick={onCancel}>
          Cancel
        </Button>
        <Box sx={{ flex: '1 1 auto' }} />
        {isNewChart && activeStep > 0 && (
          <Button
            variant="outlined"
            startIcon={<KeyboardArrowLeftIcon />}
            onClick={handleBack}
            sx={{ mr: 1 }}
          >
            Back
          </Button>
        )}
        {isNewChart && activeStep < steps.length - 1 ? (
          <Button
            variant="contained"
            endIcon={<KeyboardArrowRightIcon />}
            onClick={handleNext}
            disabled={!isStepValid(activeStep)}
          >
            Next
          </Button>
        ) : (
          <Button
            variant="contained"
            startIcon={isNewChart ? <CheckIcon /> : undefined}
            onClick={handleConfirm}
            disabled={!isComplete}
            title={confirmTitle}
          >
            Confirm
          </Button>
        )}
      </DialogActions>
    </CyDialog>
  )
}
