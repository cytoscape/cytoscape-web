import { IconButton, ListItemIcon, ListItemText, MenuItem } from '@mui/material'
import {
  Experimental_CssVarsProvider as CssVarsProvider,
  useTheme,
} from '@mui/material/styles'
import SvgIcon from '@mui/material/SvgIcon'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { theme } from './theme'

// jsdom has no matchMedia, which CssVarsProvider reads for the system mode.
beforeAll(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addListener: () => {},
    removeListener: () => {},
  }))
  return () => vi.unstubAllGlobals()
})

const renderWithTheme = (children: ReactNode): void => {
  render(<CssVarsProvider theme={theme}>{children}</CssVarsProvider>)
}

const styleOf = (testId: string): CSSStyleDeclaration =>
  getComputedStyle(screen.getByTestId(testId))

// Resolved the way the theme overrides do, to compare like with like.
const Reference = ({ color }: { color: 'text' | 'error' | 'disabled' }) => {
  const { vars } = useTheme() as any
  const value = {
    text: vars.palette.text.primary,
    error: vars.palette.error.main,
    disabled: vars.palette.action.disabled,
  }[color]
  return <span data-testid="reference" style={{ color: value }} />
}

describe('MuiIconButton override', () => {
  it('uses the primary text color by default', () => {
    renderWithTheme(
      <>
        <IconButton data-testid="button" />
        <Reference color="text" />
      </>,
    )
    expect(styleOf('button').color).toBe(styleOf('reference').color)
  })

  it('keeps the color prop', () => {
    renderWithTheme(
      <>
        <IconButton data-testid="button" color="error" />
        <Reference color="error" />
      </>,
    )
    expect(styleOf('button').color).toBe(styleOf('reference').color)
  })

  it('lets color="inherit" take the surrounding color', () => {
    renderWithTheme(
      <div style={{ color: 'rgb(1, 2, 3)' }}>
        <IconButton data-testid="button" color="inherit" />
      </div>,
    )
    expect(styleOf('button').color).toBe('rgb(1, 2, 3)')
  })

  it('lets sx set the color', () => {
    renderWithTheme(
      <IconButton data-testid="button" sx={{ color: 'rgb(1, 2, 3)' }} />,
    )
    expect(styleOf('button').color).toBe('rgb(1, 2, 3)')
  })

  it('keeps the disabled color', () => {
    renderWithTheme(
      <>
        <IconButton data-testid="button" disabled />
        <Reference color="disabled" />
      </>,
    )
    expect(styleOf('button').color).toBe(styleOf('reference').color)
  })
})

describe('MuiMenuItem override', () => {
  it('gives menu icons the primary text color', () => {
    renderWithTheme(
      <MenuItem>
        <ListItemIcon data-testid="slot">
          <SvgIcon />
        </ListItemIcon>
        <Reference color="text" />
      </MenuItem>,
    )
    expect(styleOf('slot').color).toBe(styleOf('reference').color)
  })

  it('lets an icon set its own color, by prop or sx', () => {
    renderWithTheme(
      <MenuItem>
        <ListItemIcon>
          <SvgIcon data-testid="prop" color="error" />
          <SvgIcon data-testid="sx" sx={{ color: 'rgb(1, 2, 3)' }} />
        </ListItemIcon>
        <Reference color="error" />
      </MenuItem>,
    )
    expect(styleOf('prop').color).toBe(styleOf('reference').color)
    expect(styleOf('sx').color).toBe('rgb(1, 2, 3)')
  })

  it('lines up inset text with the text of rows that have an icon', () => {
    renderWithTheme(
      <MenuItem>
        <ListItemIcon data-testid="slot" />
        <ListItemText data-testid="inset" inset />
      </MenuItem>,
    )
    expect(styleOf('inset').paddingLeft).toBe(styleOf('slot').minWidth)
  })
})
