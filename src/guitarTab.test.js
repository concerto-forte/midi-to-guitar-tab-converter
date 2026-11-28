import { describe, expect, it } from 'vitest'
import { midiExport, midiImport } from './midi'
import {
  convertNotesToTab,
  guitarPositionCandidates,
  optimizeGuitarPositions,
  projectNotesToTablature,
  setManualGuitarPosition,
  tabPositionToMidi
} from './guitarTab'
import { STANDARD_TUNING, TUNINGS } from './music'

function note(id, pitch, start = 0, duration = 480, extra = {}) {
  return { id, pitch, start, duration, velocity: 96, string: null, fret: null, ...extra }
}

function minimalMidiTypeZero() {
  const vlq480 = [0x83, 0x60]
  const events = [
    0, 0xff, 0x03, 4, 84, 101, 115, 116,
    0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20,
    0, 0xff, 0x58, 4, 3, 3, 24, 8,
    0, 0x91, 60, 90,
    0, 0x91, 60, 70,
    ...vlq480, 0x81, 60, 0,
    ...vlq480, 0x81, 60, 0,
    0, 0xff, 0x2f, 0
  ]
  const length = events.length
  return new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0,
    0x4d, 0x54, 0x72, 0x6b,
    (length >>> 24) & 255, (length >>> 16) & 255, (length >>> 8) & 255, length & 255,
    ...events
  ])
}

describe('guitar tablature conversion engine', () => {
  it('uses standard string numbering and exact MIDI pitch arithmetic', () => {
    expect(STANDARD_TUNING).toEqual([64, 59, 55, 50, 45, 40])
    expect(tabPositionToMidi(1, 0)).toBe(64)
    expect(tabPositionToMidi(6, 0)).toBe(40)
    expect(guitarPositionCandidates(64).some(position => 64 === STANDARD_TUNING[position.string - 1] + position.fret)).toBe(true)
  })

  it('supports Drop D, Open G and arbitrary custom tunings', () => {
    expect(guitarPositionCandidates(38, { tuning: TUNINGS['Drop D'] }))
      .toContainEqual({ string: 6, fret: 0 })
    expect(guitarPositionCandidates(62, { tuning: TUNINGS['Open G'] }))
      .toContainEqual({ string: 1, fret: 0 })
    expect(TUNINGS.DADGAD).toEqual([62, 57, 55, 50, 45, 38])
    expect(guitarPositionCandidates(38, { tuning: TUNINGS.DADGAD }))
      .toContainEqual({ string: 6, fret: 0 })
    const custom = [67, 62, 57, 52, 47, 42, 37, 32]
    expect(guitarPositionCandidates(42, { tuning: custom })).toContainEqual({ string: 6, fret: 0 })
    expect(guitarPositionCandidates(42, { tuning: custom })).toContainEqual({ string: 8, fret: 10 })
  })

  it('applies capo once and forbids frets below its position', () => {
    const config = { tuning: STANDARD_TUNING, capo: 2, maxFret: 12 }
    expect(guitarPositionCandidates(66, config)).toContainEqual({ string: 1, fret: 2 })
    expect(guitarPositionCandidates(64, config)).not.toContainEqual({ string: 1, fret: 0 })
    expect(tabPositionToMidi(1, 2, config)).toBe(66)
    expect(() => tabPositionToMidi(1, 1, config)).toThrow(/capo 2/)
    expect(guitarPositionCandidates(74, { tuning: STANDARD_TUNING, capo: 10 })).toContainEqual({ string: 1, fret: 10 })
  })

  it('returns all valid positions instead of choosing the first string', () => {
    expect(guitarPositionCandidates(64)).toEqual([
      { string: 1, fret: 0 },
      { string: 2, fret: 5 },
      { string: 3, fret: 9 },
      { string: 4, fret: 14 },
      { string: 5, fret: 19 },
      { string: 6, fret: 24 }
    ])
  })

  it('chooses a coherent preferred hand position across a phrase', () => {
    const phrase = [64, 65, 67, 69].map((pitch, index) => note(String(index), pitch, index * 480))
    const result = optimizeGuitarPositions(phrase, { preferredFret: 5 })
    expect(result.positions.slice(0, 2)).toEqual([
      { string: 2, fret: 5 },
      { string: 2, fret: 6 }
    ])
    expect(result.positions.every(position => position.fret >= 3 && position.fret <= 10)).toBe(true)
  })

  it('keeps large melodic leaps playable without exceeding the fret range', () => {
    const phrase = [40, 88, 42].map((pitch, index) => note(String(index), pitch, index * 480))
    const result = optimizeGuitarPositions(phrase, { maxFret: 24 })
    expect(result.positions).not.toBeNull()
    result.positions.forEach((position, index) => {
      expect(STANDARD_TUNING[position.string - 1] + position.fret).toBe(phrase[index].pitch)
      expect(position.fret).toBeLessThanOrEqual(24)
    })
  })

  it('assigns feasible simultaneous notes to distinct strings within hand stretch', () => {
    const chord = [60, 64, 67].map((pitch, index) => note(`c${index}`, pitch))
    const result = optimizeGuitarPositions(chord, { maxStretch: 4 })
    expect(result.positions).toHaveLength(3)
    expect(new Set(result.positions.map(position => position.string)).size).toBe(3)
  })

  it('reports chords that exceed the configured physical stretch', () => {
    const chord = [60, 64, 67].map((pitch, index) => note(`c${index}`, pitch))
    const result = optimizeGuitarPositions(chord, { maxStretch: 1 })
    expect(result.positions).toBeNull()
    expect(result.warnings[0]).toMatchObject({ type: 'unplayable-chord', noteIds: ['c0', 'c1', 'c2'] })
  })

  it('avoids using one string for overlapping sustained notes', () => {
    const notes = [note('a', 64, 0, 960), note('b', 64, 480, 480)]
    const result = optimizeGuitarPositions(notes)
    expect(result.positions).not.toBeNull()
    expect(result.positions[0].string).not.toBe(result.positions[1].string)
  })

  it('checks hand stretch across notes that overlap at different onsets', () => {
    const notes = [note('low', 45, 0, 960), note('high', 80, 480, 480)]
    const result = optimizeGuitarPositions(notes, {
      enabledStrings: [1, 2, 6],
      maxStretch: 4
    })
    expect(result.positions).toBeNull()
    expect(result.warnings[0]).toMatchObject({ type: 'unplayable-chord', noteIds: ['high'] })
  })

  it('preserves note pitch, onset, duration, velocity and voice data during conversion', () => {
    const original = note('m1', 67, 321, 240, { velocity: 81, trackId: 3, voiceId: '3:2', channel: 1 })
    const converted = convertNotesToTab([original]).notes[0]
    expect(converted).toMatchObject({
      pitch: 67, start: 321, duration: 240, velocity: 81,
      trackId: 3, voiceId: '3:2', channel: 1, positionSource: 'auto'
    })
    expect(converted.pitch).toBe(STANDARD_TUNING[converted.string - 1] + converted.fret)
  })

  it('round trips a tablature position back to its original MIDI pitch', () => {
    const source = note('a', 64)
    const placed = convertNotesToTab([source]).notes[0]
    expect(tabPositionToMidi(placed.string, placed.fret)).toBe(source.pitch)
    expect(projectNotesToTablature([placed])[0].pitch).toBe(source.pitch)
  })

  it('preserves a valid manual fingering and replaces one invalidated by a new tuning', () => {
    const manuallyPositioned = setManualGuitarPosition(note('a', 64), 2, 5)
    expect(convertNotesToTab([manuallyPositioned]).notes[0]).toMatchObject({
      string: 2, fret: 5, positionSource: 'manual'
    })
    const changedTuning = convertNotesToTab([manuallyPositioned], {
      tuning: [65, 60, 55, 50, 45, 40]
    })
    expect(changedTuning.notes[0].positionSource).toBe('auto')
    expect(changedTuning.notes[0].pitch).toBe(64)
    expect([65, 60, 55, 50, 45, 40][changedTuning.notes[0].string - 1] + changedTuning.notes[0].fret).toBe(64)
  })

  it('retains a manual position through project JSON save and reopen', () => {
    const project = {
      tuning: STANDARD_TUNING,
      notes: [setManualGuitarPosition(note('manual', 64), 2, 5)]
    }
    const reopened = JSON.parse(JSON.stringify(project))
    const result = convertNotesToTab(reopened.notes, { tuning: reopened.tuning })
    expect(result.notes[0]).toMatchObject({
      pitch: 64, string: 2, fret: 5, positionSource: 'manual'
    })
  })

  it('keeps manually selected positions visible when an impossible chord is reported', () => {
    const notes = [
      setManualGuitarPosition(note('manual-a', 64), 1, 0),
      setManualGuitarPosition(note('manual-b', 66), 1, 2)
    ]
    const result = convertNotesToTab(notes)
    expect(result.notes.map(({ string, fret, positionSource }) => ({ string, fret, positionSource }))).toEqual([
      { string: 1, fret: 0, positionSource: 'manual' },
      { string: 1, fret: 2, positionSource: 'manual' }
    ])
    expect(result.warnings[0]).toMatchObject({ type: 'unplayable-chord' })
  })

  it('rejects invalid manual pitches and disabled-string placements', () => {
    expect(() => setManualGuitarPosition(note('a', 65), 1, 0)).toThrow(/not 65/)
    expect(guitarPositionCandidates(64, { enabledStrings: [2, 3, 4, 5, 6] }))
      .not.toContainEqual({ string: 1, fret: 0 })
  })

  it('warns about out-of-range MIDI pitches without dropping the note', () => {
    const source = note('too-low', 10)
    const result = convertNotesToTab([source])
    expect(result.notes[0]).toMatchObject({ id: 'too-low', pitch: 10, string: null, fret: null })
    expect(result.warnings[0]).toMatchObject({ type: 'out-of-range', noteIds: ['too-low'] })
  })

  it('imports Type 0 polyphony, duplicate pitches, tempo, signature and channel identity', () => {
    const imported = midiImport(minimalMidiTypeZero())
    expect(imported).toMatchObject({ midiFormat: 0, tempo: 120, timeSignature: [3, 8] })
    expect(imported.tracks[0].notes).toHaveLength(2)
    expect(imported.tracks[0].notes).toEqual([
      expect.objectContaining({ pitch: 60, start: 0, duration: 480, velocity: 90, channel: 1, trackId: 1 }),
      expect.objectContaining({ pitch: 60, start: 0, duration: 960, velocity: 70, channel: 1, trackId: 1 })
    ])
  })

  it('round trips Type 1 MIDI timing, voice channels, tempo and time signature', () => {
    const project = {
      tempo: 137,
      tempoMap: [{ tick: 0, bpm: 137 }, { tick: 960, bpm: 96 }],
      timeSignature: [7, 8],
      timeSignatureMap: [
        { tick: 0, numerator: 7, denominator: 8 },
        { tick: 1920, numerator: 3, denominator: 4 }
      ],
      tracks: [{
        id: 1, name: 'Lead', notes: [
          note('a', 64, 240, 720, { velocity: 82, channel: 4 })
        ]
      }]
    }
    const imported = midiImport(midiExport(project))
    expect(imported.midiFormat).toBe(1)
    expect(imported).toMatchObject({ tempo: 137, timeSignature: [7, 8] })
    expect(imported.tempoMap).toEqual([{ tick: 0, bpm: 137 }, { tick: 960, bpm: 96 }])
    expect(imported.timeSignatureMap).toEqual([
      { tick: 0, numerator: 7, denominator: 8 },
      { tick: 1920, numerator: 3, denominator: 4 }
    ])
    expect(imported.tracks[0].notes[0]).toMatchObject({
      start: 240, duration: 720, pitch: 64, velocity: 82, channel: 4, trackId: 1
    })
  })

  it('returns an empty result for an empty MIDI note collection', () => {
    expect(convertNotesToTab([])).toEqual({ notes: [], warnings: [] })
  })
})
