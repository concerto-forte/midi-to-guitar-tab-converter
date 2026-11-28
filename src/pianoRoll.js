export const PIANO_ROLL = {
  ticksPerBar: 1920,
  pixelsPerBar: 192,
  rowHeight: 20,
  snapTicks: 120,
  defaultNoteTicks: 480,
  minNoteTicks: 120
}

export function snapPianoTick(tick) {
  return Math.round(tick / PIANO_ROLL.snapTicks) * PIANO_ROLL.snapTicks
}

export function tickToPixels(tick, pixelsPerBar, zoom = 1) {
  return tick / PIANO_ROLL.ticksPerBar * pixelsPerBar * zoom
}

export function getPianoRollWheelAction({ ctrlKey, metaKey, shiftKey, deltaX, deltaY }) {
  const delta = deltaY || deltaX
  if (!delta) return null
  if (ctrlKey || metaKey) return { type: 'zoom', delta }
  if (shiftKey) return { type: 'horizontal', delta }
  return null
}

export function nextHorizontalZoom(currentZoom, delta) {
  return Math.max(0.5, Math.min(4, Math.round(currentZoom * Math.exp(-delta * 0.0015) * 1000) / 1000))
}

export function movePianoNotes(notes, selectedIds, deltaTicks, deltaPitch) {
  const selected = new Set(selectedIds)
  return notes.map(note => selected.has(note.id)
    ? {
        ...note,
        start: Math.max(0, note.start + deltaTicks),
        pitch: Math.max(0, Math.min(127, note.pitch + deltaPitch))
      }
    : note)
}

export function resizePianoNote(note, edge, deltaTicks) {
  if (edge === 'right') {
    return {
      ...note,
      duration: Math.max(PIANO_ROLL.minNoteTicks, snapPianoTick(note.duration + deltaTicks))
    }
  }

  const end = note.start + note.duration
  const start = Math.max(0, Math.min(
    end - PIANO_ROLL.minNoteTicks,
    snapPianoTick(note.start + deltaTicks)
  ))
  return { ...note, start, duration: end - start }
}

export function selectPianoNotes(notes, highestPitch, zoom, bounds) {
  const left = Math.min(bounds.left, bounds.right)
  const right = Math.max(bounds.left, bounds.right)
  const top = Math.min(bounds.top, bounds.bottom)
  const bottom = Math.max(bounds.top, bounds.bottom)

  return notes.filter(note => {
    const noteLeft = note.start / PIANO_ROLL.ticksPerBar * PIANO_ROLL.pixelsPerBar * zoom
    const noteTop = (highestPitch - note.pitch) * PIANO_ROLL.rowHeight
    const noteRight = noteLeft + Math.max(
      12,
      note.duration / PIANO_ROLL.ticksPerBar * PIANO_ROLL.pixelsPerBar * zoom
    )
    const noteBottom = noteTop + PIANO_ROLL.rowHeight
    return noteLeft <= right && noteRight >= left && noteTop <= bottom && noteBottom >= top
  }).map(note => note.id)
}

export function selectPianoNoteRange(notes, anchorId, targetId) {
  const ordered = notes.map((note, index) => ({ note, index }))
    .sort((a, b) => a.note.start - b.note.start || a.note.pitch - b.note.pitch || a.index - b.index)
    .map(item => item.note.id)
  const anchorIndex = ordered.indexOf(anchorId)
  const targetIndex = ordered.indexOf(targetId)
  if (anchorIndex < 0 || targetIndex < 0) return [targetId]
  return ordered.slice(Math.min(anchorIndex, targetIndex), Math.max(anchorIndex, targetIndex) + 1)
}

export function constrainPianoMove(deltaTicks, deltaPitch, { ctrlKey, metaKey, shiftKey }) {
  if (shiftKey) return { deltaTicks: 0, deltaPitch }
  if (ctrlKey || metaKey) return { deltaTicks, deltaPitch: 0 }
  return { deltaTicks, deltaPitch }
}

export function pastePianoNotes(notes, targetTick, idPrefix) {
  if (!notes.length) return []
  const origin = Math.min(...notes.map(note => note.start))
  return notes.map((note, index) => ({
    ...note,
    id: `${idPrefix}-${index}`,
    start: Math.max(0, targetTick + note.start - origin)
  }))
}
