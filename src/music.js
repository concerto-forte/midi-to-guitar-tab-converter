import {
  STANDARD_GUITAR_TUNING,
  guitarPositionCandidates,
  optimizeGuitarPositions,
  projectNotesToTablature as projectTabNotes
} from './guitarTab'

export const STANDARD_TUNING = STANDARD_GUITAR_TUNING
export const TUNINGS = {
  'Standard E': STANDARD_TUNING,
  'Drop D': [64, 59, 55, 50, 45, 38],
  'DADGAD': [62, 57, 55, 50, 45, 38],
  'Open G': [62, 59, 55, 50, 43, 38],
  'Open D': [62, 57, 54, 50, 45, 38],
  'Half-step down': [63, 58, 54, 49, 44, 39],
  'Whole-step down': [62, 57, 53, 48, 43, 38]
}

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

export function pitchName(pitch) {
  return `${NOTE_NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`
}

export function candidatesForPitch(pitch, tuning = STANDARD_TUNING, fretCount = 24) {
  return guitarPositionCandidates(pitch, Array.isArray(tuning)
    ? { tuning, maxFret: fretCount }
    : tuning)
}

export function projectNotesToTablature(notes, tuning = STANDARD_TUNING, fretCount = 24) {
  return projectTabNotes(notes, Array.isArray(tuning) ? { tuning, maxFret: fretCount } : tuning)
}

export function optimizeFingering(notes, tuning = STANDARD_TUNING, maxFret = 24, options = {}) {
  const config = Array.isArray(tuning) ? { ...options, tuning, maxFret } : tuning
  const result = optimizeGuitarPositions(notes, config, { preserveManual: false })
  return result.positions
}

export function recognizeChord(pitches) {
  if (!pitches.length) return { name: 'No chord', intervals: [] }
  const classes = [...new Set(pitches.map(p => ((p % 12) + 12) % 12))]
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
  const formulas = [
    ['Major', [0, 4, 7]], ['Minor', [0, 3, 7]], ['Diminished', [0, 3, 6]],
    ['Augmented', [0, 4, 8]], ['Sus4', [0, 5, 7]], ['Sus2', [0, 2, 7]],
    ['Dominant 7', [0, 4, 7, 10]], ['Major 7', [0, 4, 7, 11]],
    ['Minor 7', [0, 3, 7, 10]], ['Power', [0, 7]]
  ]
  for (let rootIndex = 0; rootIndex < 12; rootIndex++) {
    for (const [suffix, formula] of formulas) {
      const required = formula.map(interval => (rootIndex + interval) % 12)
      if (required.every(pc => classes.includes(pc))) return { name: `${names[rootIndex]} ${suffix}`, root: names[rootIndex], intervals: formula }
    }
  }
  return { name: `${names[classes[0]]} chord`, root: names[classes[0]], intervals: classes.map(pc => (pc - classes[0] + 12) % 12) }
}

export function createProject() {
  return {
    format: 'Guitar Workstation',
    formatVersion: 1,
    name: 'Untitled Guitar Project',
    tempo: 120,
    timeSignature: [4, 4],
    keySignature: 'C',
    tracks: [{
      id: 1,
      name: 'Lead Guitar',
      instrument: 'Electric Guitar',
      tuning: 'Standard E',
      capo: 0,
      maxFret: 24,
      preferredFret: 5,
      fingeringDifficulty: 'intermediate',
      enabledStrings: [1, 2, 3, 4, 5, 6],
      maxSimultaneousNotes: 6,
      muted: false,
      solo: false,
      volume: 0.8,
      notes: demoNotes()
    }],
    bars: 16
  }
}

export function demoNotes() {
  return [
    { id: 'n1', start: 0, duration: 480, pitch: 64, string: 1, fret: 0, positionSource: 'auto', velocity: 96, articulation: 'normal' },
    { id: 'n2', start: 480, duration: 480, pitch: 67, string: 2, fret: 8, positionSource: 'auto', velocity: 96, articulation: 'normal' },
    { id: 'n3', start: 960, duration: 960, pitch: 69, string: 2, fret: 10, positionSource: 'auto', velocity: 100, articulation: 'normal' }
  ]
}

export function cloneProject(project) {
  return JSON.parse(JSON.stringify(project))
}
