export const STANDARD_GUITAR_TUNING = [64, 59, 55, 50, 45, 40]

export const DEFAULT_FINGERING_WEIGHTS = {
  fretPosition: 0.4,
  fretMovement: 1.1,
  stringChange: 0.32,
  largeJump: 0.2,
  chordStretch: 0.65
}

const MAX_SEARCH_STATES = 128
const MAX_FRAME_ASSIGNMENTS = 512

export function normalizeGuitarConfig(config = {}) {
  const tuning = config.tuning ?? STANDARD_GUITAR_TUNING
  if (!Array.isArray(tuning) || tuning.length === 0
    || tuning.some(pitch => !Number.isInteger(pitch) || pitch < 0 || pitch > 127)) {
    throw new TypeError('Tuning must be a non-empty array of MIDI pitches, ordered from string 1 (highest) to the lowest string')
  }

  const capo = config.capo ?? 0
  const maxFret = config.maxFret ?? 24
  const enabledStrings = config.enabledStrings ?? tuning.map((_, index) => index + 1)
  const maxSimultaneousNotes = config.maxSimultaneousNotes ?? tuning.length
  const preferredFret = config.preferredFret ?? Math.max(capo, Math.min(5, maxFret))
  const maxStretch = config.maxStretch ?? 4
  if (!Number.isInteger(capo) || capo < 0 || capo > 10) throw new RangeError('Capo must be from 0 to 10')
  if (!Number.isInteger(maxFret) || maxFret < capo || maxFret > 36) throw new RangeError('Maximum fret must be from the capo position to 36')
  if (!Array.isArray(enabledStrings)
    || enabledStrings.some(string => !Number.isInteger(string) || string < 1 || string > tuning.length)) {
    throw new TypeError('Enabled strings must contain valid 1-based string numbers')
  }
  if (!Number.isInteger(maxSimultaneousNotes) || maxSimultaneousNotes < 1) {
    throw new RangeError('Maximum simultaneous notes must be a positive integer')
  }
  if (!Number.isInteger(preferredFret) || preferredFret < capo || preferredFret > maxFret) {
    throw new RangeError('Preferred fret must be between the capo and maximum fret')
  }
  if (!Number.isInteger(maxStretch) || maxStretch < 1) throw new RangeError('Maximum hand stretch must be a positive integer')

  const weights = { ...DEFAULT_FINGERING_WEIGHTS, ...config.weights }
  if (Object.values(weights).some(weight => !Number.isFinite(weight) || weight < 0)) {
    throw new RangeError('Fingering weights must be finite non-negative numbers')
  }

  return {
    ...config,
    tuning: [...tuning],
    capo,
    maxFret,
    enabledStrings: [...new Set(enabledStrings)],
    maxSimultaneousNotes,
    preferredFret,
    maxStretch,
    weights
  }
}

export function guitarPositionCandidates(midiPitch, config = {}) {
  if (!Number.isInteger(midiPitch) || midiPitch < 0 || midiPitch > 127) return []
  const normalized = normalizeGuitarConfig(config)
  return normalized.tuning.flatMap((openPitch, index) => {
    const string = index + 1
    const fret = midiPitch - openPitch
    return normalized.enabledStrings.includes(string)
      && fret >= normalized.capo
      && fret <= normalized.maxFret
      ? [{ string, fret }]
      : []
  })
}

export function tabPositionToMidi(string, fret, config = {}) {
  const normalized = normalizeGuitarConfig(config)
  if (!Number.isInteger(string) || string < 1 || string > normalized.tuning.length) {
    throw new RangeError(`String must be from 1 to ${normalized.tuning.length}`)
  }
  if (!normalized.enabledStrings.includes(string)) throw new RangeError(`String ${string} is disabled`)
  if (!Number.isInteger(fret) || fret < normalized.capo || fret > normalized.maxFret) {
    throw new RangeError(`Fret must be from capo ${normalized.capo} to ${normalized.maxFret}`)
  }
  return normalized.tuning[string - 1] + fret
}

export function setManualGuitarPosition(note, string, fret, config = {}) {
  const pitch = tabPositionToMidi(string, fret, config)
  if (pitch !== note.pitch) {
    throw new RangeError(`String ${string}, fret ${fret} produces MIDI pitch ${pitch}, not ${note.pitch}`)
  }
  return { ...note, string, fret, positionSource: 'manual' }
}

function isValidPosition(note, config) {
  return Number.isInteger(note.string)
    && Number.isInteger(note.fret)
    && note.string >= 1
    && note.string <= config.tuning.length
    && config.enabledStrings.includes(note.string)
    && note.fret >= config.capo
    && note.fret <= config.maxFret
    && config.tuning[note.string - 1] + note.fret === note.pitch
}

function handFretSpan(positions, capo) {
  const fretted = positions.filter(position => position.fret > capo).map(position => position.fret)
  return fretted.length ? Math.max(...fretted) - Math.min(...fretted) : 0
}

function frameAssignments(frame, active, config, noteCandidates) {
  if (frame.notes.length > config.maxSimultaneousNotes) return []
  const candidates = frame.notes
    .map(note => ({ note, options: noteCandidates.get(note.index) }))
    .sort((a, b) => a.options.length - b.options.length || a.note.pitch - b.note.pitch)
  if (candidates.some(item => item.options.length === 0)) return []

  let partials = [{ positions: [], usedStrings: new Set(active.map(item => item.string)), localCost: 0 }]
  for (const { note, options } of candidates) {
    const next = []
    for (const partial of partials) {
      for (const candidate of options) {
        if (partial.usedStrings.has(candidate.string)) continue
        const positions = [...partial.positions, { ...candidate, index: note.index }]
        const span = handFretSpan([...active, ...positions], config.capo)
        if (span > config.maxStretch) continue
        const localCost = partial.localCost
          + Math.abs(candidate.fret - config.preferredFret) * config.weights.fretPosition
          + span * config.weights.chordStretch
        next.push({
          positions,
          usedStrings: new Set([...partial.usedStrings, candidate.string]),
          localCost
        })
      }
    }
    partials = next
      .sort((a, b) => a.localCost - b.localCost)
      .slice(0, MAX_FRAME_ASSIGNMENTS)
    if (!partials.length) return []
  }
  return partials.map(partial => partial.positions)
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function stateKey(state) {
  const active = state.active.map(item => `${item.end}:${item.string}:${item.fret}`).sort().join(',')
  const previous = state.previousPositions.map(item => `${item.string}:${item.fret}`).sort().join(',')
  return `${active}|${previous}`
}

export function optimizeGuitarPositions(notes, config = {}, { preserveManual = true } = {}) {
  if (!notes.length) return { positions: [], warnings: [] }
  const normalized = normalizeGuitarConfig(config)
  const noteCandidates = new Map()
  const warnings = []

  notes.forEach((note, index) => {
    let options = guitarPositionCandidates(note.pitch, normalized)
    const hasStoredPosition = Number.isInteger(note.string) && Number.isInteger(note.fret)
    const storedIsManual = note.positionSource === 'manual'
      || (note.positionSource == null && hasStoredPosition)
    if (preserveManual && storedIsManual && hasStoredPosition) {
      if (isValidPosition(note, normalized)) options = [{ string: note.string, fret: note.fret }]
      else if (note.positionSource === 'manual') {
        warnings.push({
          type: 'invalid-manual-position',
          noteIds: [note.id],
          message: `Manual fingering for ${note.id} is not playable with the current tuning, capo, fret range, or string restrictions.`
        })
      }
    }
    if (!options.length) {
      warnings.push({
        type: 'out-of-range',
        noteIds: [note.id],
        message: `MIDI ${note.pitch} is not playable with the current guitar settings.`
      })
    }
    noteCandidates.set(index, options)
  })

  if ([...noteCandidates.values()].some(options => options.length === 0)) {
    return { positions: null, warnings }
  }

  const grouped = new Map()
  notes.forEach((note, index) => {
    const start = Number.isFinite(note.start) ? note.start : index
    if (!grouped.has(start)) grouped.set(start, [])
    grouped.get(start).push({ ...note, index, start, duration: Math.max(1, Number(note.duration) || 1) })
  })
  const frames = [...grouped.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([start, frameNotes]) => ({ start, notes: frameNotes }))

  let states = [{ cost: 0, active: [], previousPositions: [], parent: null, assignments: [] }]
  for (const frame of frames) {
    const nextStates = new Map()
    for (const state of states) {
      const active = state.active.filter(item => item.end > frame.start)
      for (const assignment of frameAssignments(frame, active, normalized, noteCandidates)) {
        const frets = assignment.filter(item => item.fret > normalized.capo).map(item => item.fret)
        const previousFrets = state.previousPositions
          .filter(item => item.fret > normalized.capo)
          .map(item => item.fret)
        let cost = state.cost
          + assignment.reduce((sum, item) =>
            sum + Math.abs(item.fret - normalized.preferredFret) * normalized.weights.fretPosition, 0)
          + handFretSpan(assignment, normalized.capo) * normalized.weights.chordStretch
        if (frets.length && previousFrets.length) {
          const movement = Math.abs(median(frets) - median(previousFrets))
          cost += movement * normalized.weights.fretMovement
          if (movement > normalized.maxStretch) {
            cost += (movement - normalized.maxStretch) ** 2 * normalized.weights.largeJump
          }
          const previousStrings = new Set(state.previousPositions.map(item => item.string))
          cost += assignment.filter(item => !previousStrings.has(item.string)).length * normalized.weights.stringChange
        }
        const nextState = {
          cost,
          active: [
            ...active,
            ...assignment.map(item => {
              const note = frame.notes.find(frameNote => frameNote.index === item.index)
              return { end: frame.start + note.duration, string: item.string, fret: item.fret }
            })
          ],
          previousPositions: assignment.map(({ string, fret }) => ({ string, fret })),
          parent: state,
          assignments: assignment
        }
        const key = stateKey(nextState)
        const prior = nextStates.get(key)
        if (!prior || nextState.cost < prior.cost) nextStates.set(key, nextState)
      }
    }

    states = [...nextStates.values()].sort((a, b) => a.cost - b.cost).slice(0, MAX_SEARCH_STATES)
    if (!states.length) {
      const noteIds = frame.notes.map(note => note.id)
      warnings.push({
        type: 'unplayable-chord',
        noteIds,
        message: `Notes at tick ${frame.start} cannot be played together within the configured string, fret, overlap, and hand-stretch limits.`
      })
      return { positions: null, warnings }
    }
  }

  const positions = Array(notes.length)
  let state = states[0]
  while (state.parent) {
    state.assignments.forEach(({ index, string, fret }) => { positions[index] = { string, fret } })
    state = state.parent
  }
  return { positions, warnings }
}

export function convertNotesToTab(notes, config = {}, { preserveManual = true } = {}) {
  const normalized = normalizeGuitarConfig(config)
  const result = optimizeGuitarPositions(notes, normalized, { preserveManual })
  if (!result.positions) {
    const unavailableIds = new Set(result.warnings
      .filter(warning => warning.type === 'out-of-range' || warning.type === 'unplayable-chord')
      .flatMap(warning => warning.noteIds))
    return {
      notes: notes.map(note => {
        if (unavailableIds.has(note.id)) {
          const hasStoredPosition = Number.isInteger(note.string) && Number.isInteger(note.fret)
          const storedIsManual = note.positionSource === 'manual'
            || (note.positionSource == null && hasStoredPosition)
          if (preserveManual && storedIsManual && isValidPosition(note, normalized)) return { ...note }
          return { ...note, string: null, fret: null }
        }
        if (preserveManual && isValidPosition(note, normalized)) return { ...note }
        const candidate = guitarPositionCandidates(note.pitch, normalized)[0]
        return {
          ...note,
          string: candidate?.string ?? null,
          fret: candidate?.fret ?? null,
          positionSource: candidate ? 'auto' : undefined
        }
      }),
      warnings: result.warnings
    }
  }
  return {
    notes: notes.map((note, index) => ({
      ...note,
      ...result.positions[index],
      positionSource: preserveManual
        && (note.positionSource === 'manual' || note.positionSource == null)
        && isValidPosition(note, normalized)
        ? 'manual'
        : 'auto'
    })),
    warnings: result.warnings
  }
}

export function projectNotesToTablature(notes, config = {}) {
  const normalized = normalizeGuitarConfig(config)
  return notes.map(note => {
    if (isValidPosition(note, normalized)) return { ...note }
    const candidate = guitarPositionCandidates(note.pitch, normalized)[0]
    return { ...note, string: candidate?.string ?? null, fret: candidate?.fret ?? null }
  })
}
