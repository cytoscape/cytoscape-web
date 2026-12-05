import type { Network } from '@/models/NetworkModel'
import { Table } from '../TableModel'
import { NetworkView } from '../ViewModel'
import { VisualProperty } from './VisualProperty'
import { VisualPropertyValueType } from './VisualPropertyValue'
import { VisualStyle } from './VisualStyle'
import { VisualEditorProperties } from './VisualStyleOptions'

export interface NetworkViewSources {
  /**
   * Network data to be used to generate view model
   */
  network: Network

  /**
   * Optional network view if there is an existing one
   */
  networkView?: NetworkView
  nodeTable: Table
  edgeTable: Table
  visualStyle: VisualStyle

  /**
   * The style's editor options. `nodeSizeLocked` and
   * `nodeCustomGraphicsSizeSync` decide where custom graphics draw.
   */
  visualEditorProperties?: Partial<VisualEditorProperties>

  /**
   * Called once when more than `MAX_CHART_NODES` nodes have a chart layer and
   * chart custom graphics were left out, with the count of those nodes.
   */
  onChartsHidden?: (chartNodeCount: number) => void
}

export interface VisualStyleFn {
  // Create the default VisualStyle
  createVisualStyle: () => VisualStyle

  /**
   * Compute the view model for the given network from the
   * visual style and network data tables
   *
   * @param data All data objects required to create
   *
   * @returns NetworkView
   */
  applyVisualStyle: (data: NetworkViewSources) => NetworkView

  nodeVisualProperties: (
    visualStyle: VisualStyle,
  ) => Array<VisualProperty<VisualPropertyValueType>>

  edgeVisualProperties: (
    visualStyle: VisualStyle,
  ) => Array<VisualProperty<VisualPropertyValueType>>

  networkVisualProperties: (
    visualStyle: VisualStyle,
  ) => Array<VisualProperty<VisualPropertyValueType>>
}
