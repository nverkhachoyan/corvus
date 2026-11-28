import { describe, expect, it } from 'vitest'
import { type EscapeState, escapeAction } from './shortcuts.logic.ts'

const BASE: EscapeState = {
  inDialog: false,
  panelVisible: false,
  panelDrawerMode: false,
  railDrawerMode: false,
  railOpen: false,
  panelTab: 'library',
  fileOpen: false,
}

describe('escapeAction', () => {
  it('yields to dialogs even when drawers and files are open', () => {
    expect(
      escapeAction({
        ...BASE,
        inDialog: true,
        panelVisible: true,
        panelDrawerMode: true,
        railDrawerMode: true,
        railOpen: true,
        panelTab: 'file',
        fileOpen: true,
      }),
    ).toBe('none')
  })

  it('closes the panel drawer before the rail drawer or open file', () => {
    expect(
      escapeAction({
        ...BASE,
        panelVisible: true,
        panelDrawerMode: true,
        railDrawerMode: true,
        railOpen: true,
        panelTab: 'file',
        fileOpen: true,
      }),
    ).toBe('close-panel-drawer')
  })

  it('closes the rail drawer when no panel drawer is open', () => {
    expect(
      escapeAction({
        ...BASE,
        railDrawerMode: true,
        railOpen: true,
        panelVisible: true,
        panelTab: 'file',
        fileOpen: true,
      }),
    ).toBe('close-rail-drawer')
  })

  it('closes the open file when docked on the File tab', () => {
    expect(
      escapeAction({
        ...BASE,
        panelVisible: true,
        panelTab: 'file',
        fileOpen: true,
      }),
    ).toBe('close-file')
  })

  it('does nothing when docked on the Library tab or when nothing is open', () => {
    expect(
      escapeAction({
        ...BASE,
        panelVisible: true,
        panelTab: 'library',
        fileOpen: true,
      }),
    ).toBe('none')
    expect(escapeAction(BASE)).toBe('none')
  })
})
