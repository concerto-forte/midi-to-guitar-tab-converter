import { describe, expect, it } from 'vitest'
import { STANDARD_TUNING, TUNINGS, pitchName, candidatesForPitch, projectNotesToTablature, optimizeFingering, recognizeChord, createProject, cloneProject } from './music'

describe('guitar music model', () => {
  it('uses standard tuning pitch values', () => {
    expect(STANDARD_TUNING).toEqual([64, 59, 55, 50, 45, 40])
  })
  it('calculates pitch names', () => {
    expect(pitchName(60)).toBe('C4')
    expect(pitchName(69)).toBe('A4')
  })
  it('maps pitches to every playable string and fret', () => {
    expect(candidatesForPitch(64, [64, 59, 55, 50, 45, 40], 24)).toContainEqual({ string: 1, fret: 0 })
    expect(candidatesForPitch(69, [64, 59, 55, 50, 45, 40], 24)).toContainEqual({ string: 2, fret: 10 })
  })
  it('rejects pitches outside the fretboard', () => {
    expect(candidatesForPitch(40, [64, 59, 55, 50, 45, 40], 24)).toEqual([{ string: 6, fret: 0 }])
  })
  it('projects the same note sequence onto the selected tuning without changing its source', () => {
    const notes = [
      { id: 'a', start: 0, duration: 480, pitch: 64, string: null, fret: null },
      { id: 'b', start: 480, duration: 480, pitch: 68, string: 1, fret: 4 },
      { id: 'c', start: 960, duration: 480, pitch: 120, string: null, fret: null }
    ]

    expect(projectNotesToTablature(notes)).toEqual([
      { ...notes[0], string: 1, fret: 0 },
      { ...notes[1], string: 1, fret: 4 },
      { ...notes[2], string: null, fret: null }
    ])
    expect(notes[0].string).toBeNull()
  })
  it('optimizes timed track notes across strings and keeps overlapping notes on separate strings', () => {
    const notes = [
      { id: 'high', start: 0, duration: 480, pitch: 64 },
      { id: 'low', start: 0, duration: 480, pitch: 60 },
      { id: 'later', start: 480, duration: 240, pitch: 62 }
    ]
    const positions = optimizeFingering(notes, STANDARD_TUNING, 12)

    expect(positions).toHaveLength(notes.length)
    expect(positions[0].string).not.toBe(positions[1].string)
    expect(positions.every((position, index) =>
      position.fret >= 0
      && position.fret <= 12
      && STANDARD_TUNING[position.string - 1] + position.fret === notes[index].pitch
    )).toBe(true)
  })
  it('rejects a track note that cannot fit within the selected maximum fret', () => {
    expect(optimizeFingering([{ start: 0, duration: 480, pitch: 100 }], STANDARD_TUNING, 12)).toBeNull()
  })
  it('recognizes major and minor chords', () => {
    expect(recognizeChord([60, 64, 67]).name).toContain('C')
    expect(recognizeChord([57, 60, 64]).name).toContain('A')
  })
  it('preserves presets by actual pitch values', () => {
    expect(TUNINGS['Drop D'][5]).toBe(38)
  })
  it('serializes and clones complete projects', () => {
    const project = createProject()
    const copy = cloneProject(project)
    copy.tracks[0].name = 'Changed'
    expect(project.tracks[0].name).toBe('Lead Guitar')
    expect(JSON.parse(JSON.stringify(project)).format).toBe('Guitar Workstation')
  })
})
