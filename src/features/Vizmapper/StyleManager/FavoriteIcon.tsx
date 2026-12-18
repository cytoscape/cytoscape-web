import StarIcon from '@mui/icons-material/Star'
import StarOutlineIcon from '@mui/icons-material/StarOutline'

/**
 * The favorite state of a style (#1070): a filled star while on, an outlined
 * one while off. The shape tells them apart, not only the color; the outline
 * takes the color of the control it is in.
 */
export const FavoriteIcon = (props: {
  favorite: boolean
}): React.ReactElement =>
  props.favorite ? (
    <StarIcon fontSize="small" color="primary" />
  ) : (
    <StarOutlineIcon fontSize="small" />
  )
