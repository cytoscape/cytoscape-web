import {
  DrawHeaderCallback,
  getMiddleCenterBias,
} from '@glideapps/glide-data-grid'

import {
  cropText,
  headerFont,
  HEADER_MENU_SPACE,
  headerTextOffset,
} from './columnFit'

/**
 * Draws a column header as Glide does (icon, then name), but crops a name
 * that would run under the header's menu button, with an ellipsis. Glide has
 * already painted the background and set the font.
 */
export const drawColumnHeader: DrawHeaderCallback = ({
  ctx,
  column,
  columnIndex,
  theme,
  rect,
  isSelected,
  spriteManager,
}) => {
  // The checkbox over the row checkboxes: Glide draws it
  if (columnIndex < 0) return false

  if (column.icon !== undefined) {
    spriteManager.drawSprite(
      column.icon,
      isSelected
        ? 'selected'
        : column.style === 'highlight'
          ? 'special'
          : 'normal',
      ctx,
      rect.x + theme.cellHorizontalPadding,
      rect.y + (rect.height - theme.headerIconSize) / 2,
      theme.headerIconSize,
      theme,
    )
  }

  const offset = headerTextOffset(column, theme)
  const name = cropText(
    column.title,
    // The width is rounded up when a column is fitted; half a pixel absorbs
    // the difference between measuring there and here
    rect.width - offset - HEADER_MENU_SPACE + 0.5,
    (text) => ctx.measureText(text).width,
  )
  ctx.fillStyle = isSelected ? theme.textHeaderSelected : theme.textHeader
  ctx.fillText(
    name,
    rect.x + offset,
    rect.y + rect.height / 2 + getMiddleCenterBias(ctx, headerFont(theme)),
  )
  return true
}
