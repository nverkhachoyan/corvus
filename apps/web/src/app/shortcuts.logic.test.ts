import { describe, expect, it } from 'vitest'
import { type EscapeState, escapeAction } from './shortcuts.logic.ts'

const BASE: EscapeState = {
  inDialog: false,
  panelVisible: false,
  panelDrawerMode: false,
  railDrawerMode: false,
  railOpen: false,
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
        fileOpen: true,
      }),
    ).toBe('close-rail-drawer')
  })

  it('closes a file open in the docked rail, with or without the Library open', () => {
    expect(escapeAction({ ...BASE, fileOpen: true })).toBe('close-file')
    expect(escapeAction({ ...BASE, panelVisible: true, fileOpen: true })).toBe('close-file')
  })

  it('does nothing when nothing is open', () => {
    expect(escapeAction(BASE)).toBe('none')
    expect(escapeAction({ ...BASE, panelVisible: true })).toBe('none')
  })
})
