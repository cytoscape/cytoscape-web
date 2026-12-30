import ArrowRightAltIcon from '@mui/icons-material/ArrowRightAlt'
import CropSquareIcon from '@mui/icons-material/CropSquare'
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined'
import HelpOutlineIcon from '@mui/icons-material/HelpOutline'
import ImageIcon from '@mui/icons-material/Image'
import NotesIcon from '@mui/icons-material/Notes'
import TextFieldsIcon from '@mui/icons-material/TextFields'

import type { AnnotationType } from '../../models/AnnotationModel'

/** The icon of each annotation type, in the panel rows, canvas and Add menus. */
export const TYPE_ICONS: Record<AnnotationType, typeof CropSquareIcon> = {
  Shape: CropSquareIcon,
  Text: TextFieldsIcon,
  BoundedText: NotesIcon,
  Image: ImageIcon,
  Arrow: ArrowRightAltIcon,
  Group: FolderOutlinedIcon,
  Unknown: HelpOutlineIcon,
}
