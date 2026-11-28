function vlq(value) {
  let buffer = value & 0x7f
  const bytes = [buffer]
  while ((value >>= 7)) {
    buffer = value & 0x7f
    bytes.unshift(buffer | 0x80)
  }
  return bytes
}

export function midiExport(project) {
  const ticksPerBeat = 480
  const chunks = []
  project.tracks.forEach((track, trackIndex) => {
    const events = []
    const nameBytes = Array.from(new TextEncoder().encode(track.name))
    events.push(...[0, 0xff, 0x03, ...vlq(nameBytes.length), ...nameBytes])
    const timelineEvents = []
    if (trackIndex === 0) {
      const tempoMap = project.tempoMap?.length ? [...project.tempoMap] : [{ tick: 0, bpm: project.tempo }]
      const firstTempo = tempoMap[0]
      if (firstTempo.tick > 0) tempoMap.unshift({ tick: 0, bpm: project.tempo })
      tempoMap.forEach(({ tick, bpm }) => {
        if (!Number.isInteger(tick) || tick < 0 || !Number.isFinite(bpm) || bpm <= 0) return
        const microsPerBeat = Math.min(0xffffff, Math.max(1, Math.round(60000000 / bpm)))
        timelineEvents.push({
          tick,
          order: 0,
          bytes: [0xff, 0x51, 3, (microsPerBeat >>> 16) & 255, (microsPerBeat >>> 8) & 255, microsPerBeat & 255]
        })
      })
      const timeSignatureMap = project.timeSignatureMap?.length
        ? [...project.timeSignatureMap]
        : [{ tick: 0, numerator: project.timeSignature?.[0] ?? 4, denominator: project.timeSignature?.[1] ?? 4 }]
      const firstSignature = timeSignatureMap[0]
      if (firstSignature.tick > 0) {
        const [numerator = 4, denominator = 4] = project.timeSignature ?? [4, 4]
        timeSignatureMap.unshift({ tick: 0, numerator, denominator })
      }
      timeSignatureMap.forEach(({ tick, numerator, denominator }) => {
        const denominatorPower = Math.round(Math.log2(denominator))
        if (!Number.isInteger(tick) || tick < 0 || !Number.isInteger(numerator) || numerator < 1 || numerator > 255
          || 2 ** denominatorPower !== denominator || denominator > 32) return
        timelineEvents.push({ tick, order: 0, bytes: [0xff, 0x58, 4, numerator, denominatorPower, 24, 8] })
      })
    }
    track.notes.forEach(note => {
      const channel = Number.isInteger(note.channel) && note.channel >= 0 && note.channel <= 15 ? note.channel : 0
      timelineEvents.push({ tick: note.start, order: 2, bytes: [0x90 | channel, note.pitch, note.velocity ?? 96] })
      timelineEvents.push({ tick: note.start + note.duration, order: 1, bytes: [0x80 | channel, note.pitch, 64] })
    })
    timelineEvents.sort((a, b) => a.tick - b.tick || a.order - b.order)
    let lastTick = 0
    timelineEvents.forEach(event => {
      events.push(...vlq(event.tick - lastTick), ...event.bytes)
      lastTick = event.tick
    })
    events.push(...[0, 0xff, 0x2f, 0])
    const trackHeader = [0x4d, 0x54, 0x72, 0x6b, ...u32(events.length)]
    chunks.push([...trackHeader, ...events])
  })
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, ...u16(project.tracks.length), ...u16(ticksPerBeat)]
  return new Uint8Array([...header, ...chunks.flat()])
}

export function midiImport(bytes) {
  const data = Uint8Array.from(bytes)
  const text = (start, length) => String.fromCharCode(...data.slice(start, start + length))
  if (text(0, 4) !== 'MThd') throw new Error('Invalid MIDI header')
  const u16 = (i) => (data[i] << 8) | data[i + 1]
  const u32 = (i) => ((data[i] * 0x1000000) + (data[i + 1] << 16) + (data[i + 2] << 8) + data[i + 3]) >>> 0
  const format = u16(8)
  if (format !== 0 && format !== 1) throw new Error(`MIDI format ${format} is not supported; use Type 0 or Type 1`)
  const division = u16(12)
  if ((division & 0x8000) !== 0) throw new Error('SMPTE MIDI division is not supported')
  if (division === 0) throw new Error('MIDI ticks-per-beat must be greater than zero')
  const trackCount = u16(10)
  const tracks = []
  const tempoEvents = []
  const timeSignatureEvents = []
  let offset = 14
  for (let trackIndex = 0; trackIndex < trackCount; trackIndex++) {
    if (text(offset, 4) !== 'MTrk') throw new Error('Invalid MIDI track')
    const length = u32(offset + 4)
    const end = offset + 8 + length
    let pos = offset + 8
    let tick = 0
    let running = null
    const active = new Map()
    const notes = []
    let name = `Track ${trackIndex + 1}`
    while (pos < end) {
      const readVlq = () => {
        let value = 0
        let byte
        do { byte = data[pos++]; value = (value << 7) | (byte & 0x7f) } while (byte & 0x80)
        return value
      }
      tick += readVlq()
      let status = data[pos]
      if (status < 0x80) status = running
      else pos++
      if (status >= 0x80 && status < 0xf0) running = status
      const kind = status & 0xf0
      if (kind === 0x90 || kind === 0x80) {
        const pitch = data[pos++]
        const velocity = data[pos++]
        const channel = status & 0x0f
        const key = `${channel}:${pitch}`
        if (kind === 0x90 && velocity > 0) {
          const voices = active.get(key) ?? []
          voices.push({ start: tick, velocity, channel })
          active.set(key, voices)
        }
        else {
          const voices = active.get(key)
          if (voices?.length) {
            const start = voices.shift()
            const ticksScale = 480 / division
            notes.push({
              id: `m${trackIndex}-${notes.length}`,
              trackId: trackIndex + 1,
              voiceId: `${trackIndex + 1}:${channel + 1}`,
              channel,
              start: Math.round(start.start * ticksScale),
              duration: Math.max(1, Math.round((tick - start.start) * ticksScale)),
              pitch,
              velocity: start.velocity,
              string: null,
              fret: null
            })
            if (!voices.length) active.delete(key)
          }
        }
      } else if (status === 0xff) {
        const type = data[pos++]
        const size = readVlq()
        if (type === 0x03) name = String.fromCharCode(...data.slice(pos, pos + size))
        if (type === 0x51 && size === 3) {
          const microsPerBeat = (data[pos] << 16) | (data[pos + 1] << 8) | data[pos + 2]
          if (microsPerBeat > 0) tempoEvents.push({ tick, bpm: Math.round(60000000 / microsPerBeat) })
        }
        if (type === 0x58 && size >= 2) {
          const denominator = 2 ** data[pos + 1]
          if (denominator <= 32 && data[pos] > 0) timeSignatureEvents.push({ tick, numerator: data[pos], denominator })
        }
        pos += size
      } else if (status === 0xf0 || status === 0xf7) {
        pos += readVlq()
      } else if (kind === 0xc0 || kind === 0xd0) pos++
      else pos += 2
    }
    tracks.push({
      id: trackIndex + 1,
      sourceTrackId: trackIndex + 1,
      name,
      instrument: 'General MIDI',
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
      notes
    })
    offset = end
  }
  const ticksScale = 480 / division
  const normalizedTempoMap = normalizeMetaMap(tempoEvents, event => ({
    tick: Math.round(event.tick * ticksScale),
    bpm: event.bpm
  }))
  const normalizedTimeSignatureMap = normalizeMetaMap(timeSignatureEvents, event => ({
    tick: Math.round(event.tick * ticksScale),
    numerator: event.numerator,
    denominator: event.denominator
  }))
  const tempoMap = normalizedTempoMap.length ? normalizedTempoMap : [{ tick: 0, bpm: 120 }]
  if (tempoMap[0].tick > 0) tempoMap.unshift({ tick: 0, bpm: 120 })
  const timeSignatureMap = normalizedTimeSignatureMap.length
    ? normalizedTimeSignatureMap
    : [{ tick: 0, numerator: 4, denominator: 4 }]
  if (timeSignatureMap[0].tick > 0) timeSignatureMap.unshift({ tick: 0, numerator: 4, denominator: 4 })
  return {
    format: 'Guitar Workstation',
    formatVersion: 1,
    midiFormat: format,
    midiTicksPerBeat: division,
    name: 'Imported MIDI',
    tempo: tempoMap[0].bpm,
    tempoMap,
    timeSignature: [timeSignatureMap[0].numerator, timeSignatureMap[0].denominator],
    timeSignatureMap,
    keySignature: 'C',
    bars: 64,
    tracks
  }
}

function normalizeMetaMap(events, toNormalizedEvent) {
  const byTick = new Map()
  events.forEach(event => {
    const normalized = toNormalizedEvent(event)
    byTick.set(normalized.tick, normalized)
  })
  return [...byTick.values()].sort((a, b) => a.tick - b.tick)
}

function u16(value) { return [(value >> 8) & 0xff, value & 0xff] }
function u32(value) { return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff] }
