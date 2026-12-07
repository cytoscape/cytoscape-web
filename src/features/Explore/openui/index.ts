/**
 * The OpenUI runtime as the Explore feature uses it. Import OpenUI from here,
 * not from '@openuidev/react-lang': this module sets the flag that keeps
 * react-lang from loading its devtools from a CDN (see noRemoteDevtools.ts),
 * and only an import that runs first can set it in time.
 */
import './noRemoteDevtools'

export {
  type ComponentRenderProps,
  createLibrary,
  createParser,
  defineComponent,
  type OpenUIError,
  reactive,
  Renderer,
  useIsStreaming,
  useStateField,
} from '@openuidev/react-lang'
