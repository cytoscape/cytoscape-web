import {
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
} from '@mui/material'
import { useState } from 'react'

import { CyDialog } from '../../../../components/CyDialog'
import { createAnnotation } from '../../../../data/edit/annotationEdits'
import type { IdType } from '../../../../models/IdType'

/** Size of an image that does not load: the painter draws a placeholder. */
export const FALLBACK_IMAGE_SIZE = { width: 100, height: 100 }

const LOAD_TIMEOUT_MS = 5000

/**
 * The image's natural pixel size, used as its size in network units (Desktop
 * `ImageAnnotationImpl.java:119-120`). An image that fails to load, or takes
 * longer than five seconds, gets `FALLBACK_IMAGE_SIZE`: the annotation is
 * still created, so a slow or offline image host never blocks the edit.
 */
export const loadImageSize = (
  url: string,
): Promise<{ width: number; height: number }> =>
  new Promise((resolve) => {
    const image = new Image()
    const timer = setTimeout(
      () => resolve(FALLBACK_IMAGE_SIZE),
      LOAD_TIMEOUT_MS,
    )
    image.onload = () => {
      clearTimeout(timer)
      resolve(
        image.naturalWidth > 0 && image.naturalHeight > 0
          ? { width: image.naturalWidth, height: image.naturalHeight }
          : FALLBACK_IMAGE_SIZE,
      )
    }
    image.onerror = () => {
      clearTimeout(timer)
      resolve(FALLBACK_IMAGE_SIZE)
    }
    image.src = url
  })

/**
 * Why `url` cannot be an image annotation's URL, or `undefined` when it can.
 * Only `http(s)` and `data:` images draw for every reader (a browser cannot
 * read a `file:` URL, and an uploaded image would need an image store). `|`
 * and `=` are allowed: `imageUrlToken` percent-encodes them on insert.
 */
export const imageUrlProblem = (url: string): string | undefined => {
  const trimmed = url.trim()
  if (trimmed === '') return 'Enter the URL of an image.'
  if (/^data:/i.test(trimmed)) {
    if (!/^data:image\//i.test(trimmed)) {
      return 'A data: URL must hold an image: start it with data:image/.'
    }
    if (!trimmed.includes(',')) {
      return 'A data: URL needs a comma between its type and its data.'
    }
    return undefined
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(trimmed)?.[0]
    return scheme === undefined
      ? 'Start the URL with http://, https:// or data:image/.'
      : `A browser cannot load "${scheme}" images here. Use an http, https or data: image URL.`
  }
  if (!URL.canParse(trimmed)) {
    return 'This is not a valid web address.'
  }
  return undefined
}

/**
 * Creates an Image annotation centred on `point` at the image's natural size
 * (Desktop `AddAnnotationTask.java:121-142`). The stored `URL` is
 * `imageUrlToken(url)`: `|` and `=` percent-encoded.
 */
export const insertImageAnnotation = async (
  networkId: IdType,
  point: { x: number; y: number },
  url: string,
): Promise<string | undefined> => {
  const size = await loadImageSize(url)
  return createAnnotation(networkId, {
    type: 'Image',
    x: point.x,
    y: point.y,
    url,
    ...size,
  })
}

interface AnnotationImageDialogProps {
  readonly open: boolean
  readonly onCancel: () => void
  readonly onInsert: (url: string) => void
}

/**
 * Asks for the URL of a new Image annotation. URL input only: no upload and
 * no image store: the URL is all `__Annotations` keeps, so the image must
 * load from it for every reader.
 */
export const AnnotationImageDialog = ({
  open,
  onCancel,
  onInsert,
}: AnnotationImageDialogProps): JSX.Element => {
  const [url, setUrl] = useState('')
  const [touched, setTouched] = useState(false)
  const problem = imageUrlProblem(url)
  const close = (then: () => void) => (): void => {
    setUrl('')
    setTouched(false)
    then()
  }
  const insert = (): void => {
    setTouched(true)
    if (problem === undefined) {
      close(() => onInsert(url.trim()))()
    }
  }
  return (
    <CyDialog
      open={open}
      data-testid="annotation-image-dialog"
      maxWidth="sm"
      fullWidth
    >
      <DialogTitle>Add Image Annotation</DialogTitle>
      <DialogContent>
        <TextField
          autoFocus
          fullWidth
          margin="dense"
          size="small"
          label="Image URL"
          placeholder="https://example.org/image.png"
          value={url}
          error={touched && problem !== undefined}
          helperText={touched ? problem : undefined}
          inputProps={{ 'data-testid': 'annotation-image-url' }}
          onChange={(event) => setUrl(event.target.value)}
          onBlur={() => setTouched(true)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') insert()
          }}
        />
      </DialogContent>
      <DialogActions>
        <Button data-testid="annotation-image-cancel" onClick={close(onCancel)}>
          Cancel
        </Button>
        <Button
          data-testid="annotation-image-insert"
          variant="contained"
          disabled={touched && problem !== undefined}
          onClick={insert}
        >
          Insert
        </Button>
      </DialogActions>
    </CyDialog>
  )
}
