import { describe, expect, it } from 'vitest'
import { midiExport, midiImport } from './midi'

function projectWithNotes(notes) {
  return {
    format: 'Guitar Workstation',
    formatVersion: 1,
    name: 'Test',
    tempo: 120,
    timeSignature: [4, 4],
    keySignature: 'C',
    tracks: [{ id: 1, name: 'Lead', instrument: 'Electric Guitar', tuning: 'Standard E', muted: false, solo: false, volume: 0.8, notes }]
  }
}

describe('MIDI processing', () => {
  it('exports a valid MIDI header', () => {
    const bytes = midiExport(projectWithNotes([]))
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('MThd')
  })
  it('round trips a melody with timing and velocity', () => {
    const original = projectWithNotes([
      { id: 'one', start: 480, duration: 960, pitch: 64, velocity: 88 },
      { id: 'two', start: 1440, duration: 480, pitch: 67, velocity: 104 }
    ])
    const imported = midiImport(midiExport(original))
    expect(imported.tracks[0].notes).toHaveLength(2)
    expect(imported.tracks[0].notes[0]).toMatchObject({ start: 480, duration: 960, pitch: 64, velocity: 88 })
  })
  it('round trips simultaneous chord notes', () => {
    const original = projectWithNotes([
      { id: 'a', start: 0, duration: 480, pitch: 60, velocity: 96 },
      { id: 'b', start: 0, duration: 480, pitch: 64, velocity: 96 },
      { id: 'c', start: 0, duration: 480, pitch: 67, velocity: 96 }
    ])
    const imported = midiImport(midiExport(original))
    expect(imported.tracks[0].notes.map(note => note.pitch).sort()).toEqual([60, 64, 67])
  })
  it('imports and exports multiple tracks', () => {
    const original = projectWithNotes([{ id: 'a', start: 0, duration: 480, pitch: 40, velocity: 96 }])
    original.tracks.push({ ...original.tracks[0], id: 2, name: 'Bass', notes: [{ id: 'b', start: 480, duration: 480, pitch: 43, velocity: 80 }] })
    const imported = midiImport(midiExport(original))
    expect(imported.tracks).toHaveLength(2)
    expect(imported.tracks[1].notes[0].pitch).toBe(43)
  })
  it('preserves tempo', () => {
    const original = projectWithNotes([])
    original.tempo = 135
    expect(midiImport(midiExport(original)).tempo).toBe(135)
  })
  it('rejects malformed MIDI data', () => {
    expect(() => midiImport(new Uint8Array([1, 2, 3, 4]))).toThrow('Invalid MIDI header')
  })
})
