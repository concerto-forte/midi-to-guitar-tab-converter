import { describe, expect, it } from 'vitest'
import {
  movePianoNotes,
  pastePianoNotes,
  resizePianoNote,
  constrainPianoMove,
  getPianoRollWheelAction,
  nextHorizontalZoom,
  selectPianoNoteRange,
  selectPianoNotes,
  snapPianoTick,
  tickToPixels
} from './pianoRoll'

describe('Piano Roll editing', () => {
  it('snaps positions to sixteenth-note ticks', () => {
    expect(snapPianoTick(485)).toBe(480)
    expect(snapPianoTick(540)).toBe(600)
  })

  it('maps the same tick positions consistently across editor views', () => {
    expect(tickToPixels(480, 192)).toBe(48)
    expect(tickToPixels(1920, 192)).toBe(192)
  })

  it('maps Ctrl-wheel to horizontal zoom and Shift-wheel to horizontal scrolling', () => {
    expect(getPianoRollWheelAction({ ctrlKey: true, shiftKey: false, deltaX: 0, deltaY: -120 }))
      .toEqual({ type: 'zoom', delta: -120 })
    expect(getPianoRollWheelAction({ ctrlKey: false, metaKey: true, shiftKey: false, deltaX: 0, deltaY: -120 }))
      .toEqual({ type: 'zoom', delta: -120 })
    expect(getPianoRollWheelAction({ ctrlKey: false, shiftKey: true, deltaX: 0, deltaY: 120 }))
      .toEqual({ type: 'horizontal', delta: 120 })
    expect(getPianoRollWheelAction({ ctrlKey: false, shiftKey: false, deltaX: 20, deltaY: 0 }))
      .toBeNull()
  })

  it('zooms horizontally in the wheel direction and clamps the zoom range', () => {
    expect(nextHorizontalZoom(1, -120)).toBeGreaterThan(1)
    expect(nextHorizontalZoom(1, 120)).toBeLessThan(1)
    expect(nextHorizontalZoom(4, -120)).toBe(4)
    expect(nextHorizontalZoom(0.5, 120)).toBe(0.5)
  })

  it('moves selected notes while preserving other notes and pitch bounds', () => {
    const notes = [
      { id: 'a', start: 120, duration: 480, pitch: 64 },
      { id: 'b', start: 600, duration: 480, pitch: 67 }
    ]

    expect(movePianoNotes(notes, ['a'], -240, 2)).toEqual([
      { ...notes[0], start: 0, pitch: 66 },
      notes[1]
    ])
    expect(movePianoNotes(notes, ['a'], 0, 100)[0].pitch).toBe(127)
  })

  it('constrains modifier-drag to one axis and selects shift-click ranges in timeline order', () => {
    expect(constrainPianoMove(240, 2, { ctrlKey: true, metaKey: false, shiftKey: false }))
      .toEqual({ deltaTicks: 240, deltaPitch: 0 })
    expect(constrainPianoMove(240, 2, { ctrlKey: false, metaKey: false, shiftKey: true }))
      .toEqual({ deltaTicks: 0, deltaPitch: 2 })

    const notes = [
      { id: 'later', start: 960, pitch: 60 },
      { id: 'first', start: 0, pitch: 64 },
      { id: 'middle', start: 480, pitch: 62 }
    ]
    expect(selectPianoNoteRange(notes, 'first', 'later')).toEqual(['first', 'middle', 'later'])
  })

  it('resizes either edge without allowing a zero-length note', () => {
    const note = { id: 'a', start: 480, duration: 480, pitch: 64 }

    expect(resizePianoNote(note, 'left', 120)).toEqual({ ...note, start: 600, duration: 360 })
    expect(resizePianoNote(note, 'right', -600).duration).toBe(120)
  })

  it('selects notes that intersect the dragged region', () => {
    const notes = [
      { id: 'a', start: 480, duration: 480, pitch: 64 },
      { id: 'b', start: 960, duration: 480, pitch: 64 },
      { id: 'c', start: 480, duration: 480, pitch: 60 }
    ]

    expect(selectPianoNotes(notes, 72, 1, { left: 45, top: 150, right: 65, bottom: 170 })).toEqual(['a'])
  })

  it('pastes a copied group at the target tick and retains relative timing', () => {
    const notes = [
      { id: 'a', start: 480, duration: 480, pitch: 64 },
      { id: 'b', start: 960, duration: 240, pitch: 67 }
    ]

    expect(pastePianoNotes(notes, 1920, 'paste')).toEqual([
      { ...notes[0], id: 'paste-0', start: 1920 },
      { ...notes[1], id: 'paste-1', start: 2400 }
    ])
  })
})
