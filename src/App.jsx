import { useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import { TUNINGS, STANDARD_TUNING, pitchName, recognizeChord, createProject, cloneProject, optimizeFingering } from './music'
import { midiExport, midiImport } from './midi'
import { PIANO_ROLL, constrainPianoMove, getPianoRollWheelAction, movePianoNotes, nextHorizontalZoom, pastePianoNotes, resizePianoNote, selectPianoNoteRange, selectPianoNotes, snapPianoTick, tickToPixels } from './pianoRoll'
import { DEFAULT_FINGERING_WEIGHTS, convertNotesToTab, guitarPositionCandidates, setManualGuitarPosition } from './guitarTab'

const MODES = ['Notation', 'Fretboard', 'Chords', 'Score + Tab']
const FINGERING_PROFILES = {
  beginner: { maxStretch: 3, weights: { fretMovement: 1.5, stringChange: 0.55, largeJump: 0.3 } },
  intermediate: { maxStretch: 4, weights: {} },
  advanced: { maxStretch: 6, weights: { fretMovement: 0.8, stringChange: 0.2, largeJump: 0.12 } }
}
const FINGERING_WEIGHT_LABELS = {
  fretPosition: 'Preferred position',
  fretMovement: 'Hand movement',
  stringChange: 'String changes',
  largeJump: 'Large jumps',
  chordStretch: 'Chord stretch'
}

function tabConfigForTrack(track) {
  const tuning = track.tuning === 'Custom'
    ? track.customTuning ?? STANDARD_TUNING
    : TUNINGS[track.tuning] ?? STANDARD_TUNING
  const profile = FINGERING_PROFILES[track.fingeringDifficulty] ?? FINGERING_PROFILES.intermediate
  return {
    ...profile,
    tuning,
    capo: track.capo ?? 0,
    maxFret: track.maxFret ?? 24,
    enabledStrings: track.enabledStrings ?? tuning.map((_, index) => index + 1),
    maxSimultaneousNotes: track.maxSimultaneousNotes ?? tuning.length,
    preferredFret: Math.max(track.capo ?? 0, Math.min(track.preferredFret ?? 5, track.maxFret ?? 24)),
    weights: { ...DEFAULT_FINGERING_WEIGHTS, ...profile.weights, ...track.fingeringWeights }
  }
}

function warningSummary(warnings) {
  if (!warnings.length) return ''
  const unique = [...new Set(warnings.map(warning => warning.message))]
  return unique.slice(0, 2).join(' ')
}

function Icon({ name }) {
  const icons = { play: '▶', pause: 'Ⅱ', stop: '■', undo: '↶', redo: '↷', save: '▣', open: '⌑', plus: '+', copy: '▢', delete: '⌫' }
  return <span aria-hidden="true">{icons[name] ?? name}</span>
}

function App() {
  const [project, setProject] = useState(createProject)
  const [activeTrackId, setActiveTrackId] = useState(1)
  const [mode, setMode] = useState('Tablature')
  const [sequenceView, setSequenceView] = useState('Tablature')
  const [selectedIds, setSelectedIds] = useState([])
  const [playing, setPlaying] = useState(false)
  const [position, setPosition] = useState(0)
  const [history, setHistory] = useState([])
  const [future, setFuture] = useState([])
  const [toast, setToast] = useState('')
  const [horizontalZoom, setHorizontalZoom] = useState(1)
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [metronomeEnabled, setMetronomeEnabled] = useState(false)
  const [holdPositionOnPause, setHoldPositionOnPause] = useState(true)
  const audioRef = useRef(null)
  const pianoClipboardRef = useRef([])
  const playbackPositionRef = useRef(position)
  const playbackStartPositionRef = useRef(position)
  const rulerRef = useRef(null)
  const activeTrack = project.tracks.find(track => track.id === activeTrackId) ?? project.tracks[0]
  const tabConfig = useMemo(() => tabConfigForTrack(activeTrack), [activeTrack])
  const tabProjection = useMemo(
    () => convertNotesToTab(activeTrack.notes, tabConfig, { preserveManual: true }),
    [activeTrack.notes, tabConfig]
  )
  const fretCount = tabConfig.maxFret
  const timelineEndTick = Math.max(
    Math.max(1, project.bars ?? 16) * PIANO_ROLL.ticksPerBar,
    ...project.tracks.flatMap(track => track.notes.map(note => note.start + note.duration))
  )
  const timelineBarCount = Math.max(1, Math.ceil(timelineEndTick / PIANO_ROLL.ticksPerBar))
  const rulerLeftOffset = mode === 'Piano Roll' ? 66
    : mode === 'Tablature' || mode === 'Score + Tab' ? 56
      : 32

  const notify = message => {
    setToast(message)
    window.clearTimeout(notify.timer)
    notify.timer = window.setTimeout(() => setToast(''), 2200)
  }

  const commit = nextProject => {
    setHistory(items => [...items.slice(-49), cloneProject(project)])
    setFuture([])
    setProject(nextProject)
  }

  const undo = () => {
    if (!history.length) return
    setFuture(items => [cloneProject(project), ...items])
    setProject(history.at(-1))
    setHistory(items => items.slice(0, -1))
  }

  const redo = () => {
    if (!future.length) return
    setHistory(items => [...items, cloneProject(project)])
    setProject(future[0])
    setFuture(items => items.slice(1))
  }

  const updateTrack = patch => commit({
    ...project,
    tracks: project.tracks.map(track => track.id === activeTrackId ? { ...track, ...patch } : track)
  })

  const updateTempo = value => {
    const tempo = Number(value)
    if (!Number.isFinite(tempo) || tempo <= 0 || tempo > 1000) return
    const tempoMap = project.tempoMap?.length
      ? [{ tick: 0, bpm: tempo }, ...project.tempoMap.filter(event => event.tick > 0)]
      : project.tempoMap
    commit({ ...project, tempo, tempoMap })
  }

  const updateTrackTabSettings = patch => {
    const nextTrack = { ...activeTrack, ...patch }
    try {
      const converted = convertNotesToTab(activeTrack.notes, tabConfigForTrack(nextTrack), { preserveManual: true })
      updateTrack({ ...patch, notes: converted.notes })
      if (converted.warnings.length) notify(warningSummary(converted.warnings))
    } catch (error) {
      notify(error.message)
    }
  }

  const changeTrackTuning = tuningName => {
    const currentTuning = activeTrack.tuning === 'Custom'
      ? activeTrack.customTuning ?? STANDARD_TUNING
      : TUNINGS[activeTrack.tuning] ?? STANDARD_TUNING
    updateTrackTabSettings({
      tuning: tuningName,
      customTuning: tuningName === 'Custom'
        ? activeTrack.customTuning ?? [...currentTuning]
        : activeTrack.customTuning
    })
  }

  const changeCustomStringPitch = (index, pitch) => {
    if (pitch === '' || !Number.isInteger(Number(pitch)) || Number(pitch) < 0 || Number(pitch) > 127) return
    const tuning = [...(activeTrack.customTuning ?? STANDARD_TUNING)]
    tuning[index] = Number(pitch)
    updateTrackTabSettings({ tuning: 'Custom', customTuning: tuning })
  }

  const changeCustomStringCount = count => {
    if (!Number.isInteger(count) || count < 1 || count > 12) return
    const tuning = [...tabConfig.tuning]
    while (tuning.length > count) tuning.pop()
    while (tuning.length < count) tuning.push(Math.max(0, tuning[tuning.length - 1] - 5))
    const enabledStrings = Array.from({ length: count }, (_, index) => index + 1)
      .filter(string => tabConfig.enabledStrings.includes(string) || string > tabConfig.tuning.length)
    updateTrackTabSettings({
      tuning: 'Custom',
      customTuning: tuning,
      enabledStrings,
      maxSimultaneousNotes: Math.min(tabConfig.maxSimultaneousNotes, count)
    })
  }

  const deleteSelected = () => {
    if (!selectedIds.length) return
    updateTrack({ notes: activeTrack.notes.filter(note => !selectedIds.includes(note.id)) })
    setSelectedIds([])
  }

  const selectAdjacentNote = direction => {
    const notes = activeTrack.notes.slice()
      .sort((a, b) => a.start - b.start || a.pitch - b.pitch)
    if (!notes.length) {
      setSelectedIds([])
      return
    }
    const selectedIndex = notes.findIndex(note => note.id === selectedIds[selectedIds.length - 1])
    const nextIndex = selectedIndex < 0
      ? direction > 0 ? 0 : notes.length - 1
      : Math.max(0, Math.min(notes.length - 1, selectedIndex + direction))
    setSelectedIds([notes[nextIndex].id])
  }

  const activateAudio = async () => {
    const AudioContext = window.AudioContext || window.webkitAudioContext
    if (!AudioContext) throw new Error('Audio playback is not supported on this device')
    if (!audioRef.current) audioRef.current = new AudioContext()
    if (audioRef.current.state !== 'running') await audioRef.current.resume()
    if (audioRef.current.state !== 'running') {
      throw new Error(`Audio context did not start (state: ${audioRef.current.state})`)
    }
    return audioRef.current
  }

  const reportAudioError = error => {
    console.error('[audio] Playback could not start:', error)
    notify(`Audio could not start: ${error instanceof Error ? error.message : String(error)}`)
  }

  const seekToTick = tick => {
    const nextPosition = Math.max(0, Math.min(timelineEndTick, Math.round(tick)))
    playbackPositionRef.current = nextPosition
    setPosition(nextPosition)
  }

  const stopPlayback = () => {
    setPlaying(false)
    seekToTick(0)
  }

  const togglePlayback = async () => {
    if (playing) {
      setPlaying(false)
      if (!holdPositionOnPause) seekToTick(playbackStartPositionRef.current)
      return
    }
    playbackStartPositionRef.current = position
    if (soundEnabled || metronomeEnabled) {
      try { await activateAudio() } catch (error) { reportAudioError(error); return }
    }
    setPlaying(true)
  }

  const toggleAudio = async () => {
    const nextEnabled = !soundEnabled
    if (nextEnabled) {
      try { await activateAudio() } catch (error) { reportAudioError(error); return }
    }
    setSoundEnabled(nextEnabled)
  }

  const toggleMetronome = async () => {
    const nextEnabled = !metronomeEnabled
    if (nextEnabled && playing) {
      try { await activateAudio() } catch (error) { reportAudioError(error); return }
    }
    setMetronomeEnabled(nextEnabled)
  }

  const playMetronomeClick = (context, accent) => {
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    const endTime = context.currentTime + 0.05
    oscillator.type = 'square'
    oscillator.frequency.value = accent ? 1320 : 880
    gain.gain.setValueAtTime(0.08, context.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001, endTime)
    oscillator.connect(gain).connect(context.destination)
    oscillator.start()
    oscillator.stop(endTime)
  }

  const syncRulerScroll = scrollLeft => {
    if (rulerRef.current) rulerRef.current.scrollLeft = scrollLeft
  }

  const seekFromRuler = event => {
    const bounds = event.currentTarget.getBoundingClientRect()
    const timelineX = event.clientX - bounds.left + event.currentTarget.scrollLeft - rulerLeftOffset
    const measureWidth = PIANO_ROLL.pixelsPerBar * horizontalZoom
    seekToTick(timelineX / measureWidth * PIANO_ROLL.ticksPerBar)
  }

  useEffect(() => {
    const handler = event => {
      const isTextEntry = event.target instanceof Element
        && event.target.closest('input, textarea, select, [contenteditable="true"]')
      if ((event.ctrlKey || event.metaKey) && mode === 'Piano Roll' && !isTextEntry) {
        const key = event.key.toLowerCase()
        if (key === 'c') {
          event.preventDefault()
          pianoClipboardRef.current = activeTrack.notes
            .filter(note => selectedIds.includes(note.id))
            .map(note => ({ ...note }))
          return
        }
        if (key === 'v') {
          event.preventDefault()
          const copies = pastePianoNotes(pianoClipboardRef.current, position, `n-${Date.now()}`)
          if (copies.length) {
            updateTrack({ notes: [...activeTrack.notes, ...copies] })
            setSelectedIds(copies.map(note => note.id))
          }
          return
        }
        if (key === 'a') {
          event.preventDefault()
          setSelectedIds(activeTrack.notes.map(note => note.id))
          return
        }
        if (key === 'tab' && selectedIds.length) {
          event.preventDefault()
          selectAdjacentNote(-1)
          return
        }
      }
      if (mode === 'Piano Roll' && !isTextEntry && event.key === 'Tab' && selectedIds.length) {
        event.preventDefault()
        selectAdjacentNote(event.shiftKey ? -1 : 1)
        return
      }
      if (mode === 'Piano Roll' && !isTextEntry && ['Delete', 'Backspace'].includes(event.key)) {
        if (selectedIds.length) {
          event.preventDefault()
          deleteSelected()
        }
        return
      }
      if (mode === 'Piano Roll' && !isTextEntry && event.key === 'Escape') {
        setSelectedIds([])
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key === 'End' && !isTextEntry) {
        event.preventDefault()
        seekToTick(timelineEndTick)
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) redo()
        else undo()
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') { event.preventDefault(); redo() }
      if (event.code === 'Space' && !isTextEntry) {
        event.preventDefault()
        if (event.ctrlKey || event.metaKey) stopPlayback()
        else togglePlayback()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  })

  useEffect(() => {
    playbackPositionRef.current = position
  }, [position])

  useEffect(() => {
    if (!playing) return
    const ticksPerSecond = project.tempo * 8
    let lastTime = performance.now()
    let firstTick = true
    const timer = window.setInterval(() => {
      const now = performance.now()
      const elapsedTicks = (now - lastTime) * ticksPerSecond / 1000
      lastTime = now
      const tick = Math.min(timelineEndTick, playbackPositionRef.current)
      const nextTick = Math.min(timelineEndTick, tick + elapsedTicks)

      if (soundEnabled && !activeTrack.muted && audioRef.current?.state === 'running') {
        const crossedNotes = activeTrack.notes.filter(note => {
          if (firstTick && note.start === tick) return true
          return note.start > tick && note.start <= nextTick
        })
        crossedNotes.forEach(note => {
          const context = audioRef.current
          const oscillator = context.createOscillator()
          const gain = context.createGain()
          const duration = Math.max(0.08, note.duration / ticksPerSecond)
          const volume = (note.velocity ?? 96) / 127 * activeTrack.volume * 0.12
          oscillator.type = 'triangle'
          oscillator.frequency.value = 440 * 2 ** ((note.pitch - 69) / 12)
          gain.gain.setValueAtTime(Math.max(0.001, volume), context.currentTime)
          gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + duration)
          oscillator.connect(gain).connect(context.destination)
          oscillator.start()
          oscillator.stop(context.currentTime + duration)
        })
      }

      const context = audioRef.current
      if (metronomeEnabled && context?.state === 'running') {
        if (firstTick && tick % 480 === 0) {
          playMetronomeClick(context, Math.round(tick / 480) % 4 === 0)
        }
        for (let beat = Math.floor(tick / 480) + 1; beat <= Math.floor(nextTick / 480); beat += 1) {
          playMetronomeClick(context, beat % 4 === 0)
        }
      }

      firstTick = false
      playbackPositionRef.current = nextTick
      setPosition(nextTick)
      if (nextTick >= timelineEndTick) setPlaying(false)
    }, 16)
    return () => window.clearInterval(timer)
  }, [playing, project.tempo, timelineEndTick, soundEnabled, metronomeEnabled, activeTrack])

  const previewPitch = async pitch => {
    if (!soundEnabled) return
    try {
      const context = await activateAudio()
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      const endTime = context.currentTime + 0.25
      oscillator.type = 'triangle'
      oscillator.frequency.value = 440 * 2 ** ((pitch - 69) / 12)
      gain.gain.setValueAtTime(0.14, context.currentTime)
      gain.gain.exponentialRampToValueAtTime(0.001, endTime)
      oscillator.connect(gain).connect(context.destination)
      oscillator.start()
      oscillator.stop(endTime)
    } catch (error) {
      reportAudioError(error)
    }
  }

  const addTrack = () => {
    const id = Math.max(0, ...project.tracks.map(track => track.id)) + 1
    const track = {
      id,
      name: `Track ${id}`,
      instrument: 'Electric Guitar',
      tuning: 'Standard E',
      muted: false,
      solo: false,
      volume: 0.8,
      capo: 0,
      maxFret: 24,
      preferredFret: 5,
      fingeringDifficulty: 'intermediate',
      enabledStrings: [1, 2, 3, 4, 5, 6],
      maxSimultaneousNotes: 6,
      notes: []
    }
    commit({ ...project, tracks: [...project.tracks, track] })
    setActiveTrackId(id)
  }

  const deleteTrack = () => {
    if (project.tracks.length === 1) return notify('Keep at least one track')
    const tracks = project.tracks.filter(track => track.id !== activeTrackId)
    commit({ ...project, tracks })
    setActiveTrackId(tracks[0].id)
  }

  const addNote = (pitch, string, fret) => {
    const start = position
    const note = { id: `n-${Date.now()}-${pitch}`, start, duration: 480, pitch, string, fret, positionSource: 'manual', velocity: 96, articulation: 'normal' }
    updateTrack({ notes: [...activeTrack.notes, note] })
    setSelectedIds([note.id])
  }

  const addPianoNote = (pitch, start, duration = PIANO_ROLL.defaultNoteTicks) => {
    const candidate = guitarPositionCandidates(pitch, tabConfig)[0]
    const note = {
      id: `n-${Date.now()}-${pitch}`,
      start,
      duration,
      pitch,
      string: candidate?.string ?? null,
      fret: candidate?.fret ?? null,
      positionSource: candidate ? 'auto' : undefined,
      velocity: 96,
      articulation: 'normal'
    }
    updateTrack({ notes: [...activeTrack.notes, note] })
    setSelectedIds([note.id])
  }

  const toggleSequenceView = () => {
    if (mode !== 'Tablature' && mode !== 'Piano Roll') {
      setMode(sequenceView)
      return
    }
    const nextView = mode === 'Piano Roll' ? 'Tablature' : 'Piano Roll'
    setSequenceView(nextView)
    setMode(nextView)
  }

  const duplicateSelected = () => {
    const copies = activeTrack.notes.filter(note => selectedIds.includes(note.id)).map(note => ({ ...note, id: `n-${Date.now()}-${note.id}`, start: note.start + note.duration }))
    if (copies.length) updateTrack({ notes: [...activeTrack.notes, ...copies] })
  }

  const transpose = amount => updateTrack({ notes: activeTrack.notes.map(note => selectedIds.includes(note.id) ? { ...note, pitch: note.pitch + amount } : note) })

  const saveProject = async () => {
    const text = JSON.stringify(project, null, 2)
    if (window.guitarBridge) {
      const path = await window.guitarBridge.saveProject(text)
      if (path) notify(`Saved ${path}`)
    } else {
      const blob = new Blob([text], { type: 'application/json' })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob); link.download = `${project.name}.gws`; link.click()
      notify('Project downloaded')
    }
  }

  const openProject = async () => {
    if (!window.guitarBridge) return notify('Open project is available in the desktop app')
    const result = await window.guitarBridge.openProject()
    if (!result) return
    try {
      const loaded = JSON.parse(result.text)
      if (!Array.isArray(loaded.tracks) || !loaded.tracks.length) throw new Error('Project contains no tracks')
      const warnings = []
      loaded.tracks = loaded.tracks.map(track => {
        const conversion = convertNotesToTab(track.notes ?? [], tabConfigForTrack(track), { preserveManual: true })
        warnings.push(...conversion.warnings)
        return { ...track, notes: conversion.notes }
      })
      commit(loaded)
      setActiveTrackId(loaded.tracks[0].id)
      notify(warningSummary(warnings) || 'Project opened')
    } catch (error) {
      console.error('[project] Could not open project:', error)
      notify(`Could not read project: ${error.message}`)
    }
  }

  const openMidi = async () => {
    let bytes
    if (window.guitarBridge) {
      const result = await window.guitarBridge.openMidi()
      if (!result) return
      bytes = result.bytes
    } else {
      const input = document.createElement('input')
      input.type = 'file'; input.accept = '.mid,.midi'
      const file = await new Promise(resolve => { input.onchange = () => resolve(input.files[0]); input.click() })
      if (!file) return
      bytes = [...new Uint8Array(await file.arrayBuffer())]
    }
    try {
      const imported = midiImport(bytes)
      const importedNoteCount = imported.tracks.reduce((count, track) => count + track.notes.length, 0)
      if (!importedNoteCount) return notify('No MIDI note events found; the current project was left unchanged')
      const warnings = []
      imported.tracks = imported.tracks.map(track => {
        const conversion = convertNotesToTab(track.notes, tabConfigForTrack(track), { preserveManual: false })
        warnings.push(...conversion.warnings)
        return { ...track, notes: conversion.notes }
      })
      const untabbableNotes = imported.tracks.reduce(
        (total, track) => total + track.notes.filter(note => !Number.isInteger(note.string) || !Number.isInteger(note.fret)).length,
        0
      )
      commit(imported)
      setActiveTrackId(imported.tracks[0]?.id)
      setMode(untabbableNotes ? 'Piano Roll' : 'Tablature')
      const warning = warningSummary(warnings)
      notify(untabbableNotes
        ? `Imported ${importedNoteCount} notes; ${untabbableNotes} need playable tab positions. ${warning}`
        : `Imported ${importedNoteCount} notes to tablature`)
    } catch (error) { notify(error.message) }
  }

  const saveMidi = async () => {
    const bytes = [...midiExport(project)]
    if (window.guitarBridge) {
      const path = await window.guitarBridge.saveMidi(bytes)
      if (path) notify('MIDI exported')
    } else {
      const blob = new Blob([bytes], { type: 'audio/midi' })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob); link.download = 'composition.mid'; link.click()
      notify('MIDI downloaded')
    }
  }

  const optimizeTrack = () => {
    const converted = convertNotesToTab(activeTrack.notes, tabConfig, { preserveManual: false })
    updateTrack({ notes: converted.notes })
    notify(converted.warnings.length ? warningSummary(converted.warnings) : 'Fingering optimized')
  }

  const autoArrangeSelection = () => {
    const selectedNotes = activeTrack.notes.filter(note => selectedIds.includes(note.id))
    if (!selectedNotes.length) return notify('Select notes to auto arrange')
    const positions = optimizeFingering(selectedNotes, tabConfig)
    if (!positions) return notify('Selected notes cannot be arranged into a playable fingering with the current settings')
    const placements = new Map(selectedNotes.map((note, index) => [note.id, positions[index]]))
    updateTrack({
      notes: activeTrack.notes.map(note => placements.has(note.id)
        ? { ...note, ...placements.get(note.id), positionSource: 'auto' }
        : note)
    })
    notify('Selected notes arranged')
  }

  const chord = useMemo(() => recognizeChord(activeTrack.notes.map(note => note.pitch)), [activeTrack.notes])

  return (
    <div className="app-shell">
      <header className="titlebar">
        <div className="brand"><span className="brand-mark">G</span><div><b>GUITAR WORKSTATION</b><small>PROJECT: {project.name}</small></div></div>
        <div className="main-menu">
          <button onClick={() => { commit(createProject()); setActiveTrackId(1); notify('New project') }}>File</button>
          <button onClick={openProject}>Open</button>
          <button onClick={saveProject}>Save</button>
          <button onClick={openMidi}>Import MIDI</button>
          <button onClick={saveMidi}>Export MIDI</button>
        </div>
        <div className="title-actions"><button onClick={undo} title="Undo"><Icon name="undo" /></button><button onClick={redo} title="Redo"><Icon name="redo" /></button></div>
      </header>

      <nav className="modebar">
        <button
          className={`sequence-toggle ${mode === 'Tablature' || mode === 'Piano Roll' ? 'active' : ''}`}
          aria-label={`Switch to ${mode === 'Piano Roll' ? 'guitar tablature' : 'Piano Roll'}`}
          onClick={toggleSequenceView}
        >
          <span className={mode === 'Tablature' ? 'selected-view' : ''}>Guitar</span>
          <span aria-hidden="true">↔</span>
          <span className={mode === 'Piano Roll' ? 'selected-view' : ''}>Piano</span>
        </button>
        {MODES.map(item => <button key={item} className={mode === item ? 'active' : ''} onClick={() => setMode(item)}>{item}</button>)}
      </nav>

      <div className="workspace">
        <aside className="track-panel">
          <div className="panel-heading"><span>TRACKS</span><div><button onClick={addTrack}><Icon name="plus" /></button><button onClick={deleteTrack}><Icon name="delete" /></button></div></div>
          {project.tracks.map(track => (
            <button key={track.id} className={`track ${track.id === activeTrackId ? 'active' : ''}`} onClick={() => setActiveTrackId(track.id)}>
              <span className="track-index">{track.id}</span><div><b>{track.name}</b><small>{track.instrument}</small></div>
              <span className="track-led">{track.muted ? 'M' : track.solo ? 'S' : ''}</span>
            </button>
          ))}
          <div className="instrument-panel">
            <label>Instrument</label>
            <select value={activeTrack.instrument} onChange={event => updateTrack({ instrument: event.target.value })}>
              {['Electric Guitar', 'Acoustic Guitar', 'Bass Guitar', 'Clean Guitar', 'Distorted Guitar'].map(item => <option key={item}>{item}</option>)}
            </select>
            <label>Tuning</label>
            <select value={activeTrack.tuning} onChange={event => changeTrackTuning(event.target.value)}>
              {Object.keys(TUNINGS).map(item => <option key={item}>{item}</option>)}
              <option>Custom</option>
            </select>
            {activeTrack.tuning === 'Custom' && (
              <div className="custom-tuning">
                <label>String count</label>
                <input type="number" min="1" max="12" aria-label="Custom tuning string count" value={tabConfig.tuning.length} onChange={event => {
                  const count = Number(event.target.value)
                  changeCustomStringCount(count)
                }} />
                <label>Open-string MIDI pitches (1 to {tabConfig.tuning.length})</label>
                {tabConfig.tuning.map((pitch, index) => (
                  <label className="custom-string-pitch" key={index}>
                    String {index + 1}
                    <input
                      type="number"
                      min="0"
                      max="127"
                      aria-label={`String ${index + 1} open MIDI pitch`}
                      value={pitch}
                      onChange={event => changeCustomStringPitch(index, event.target.value)}
                    />
                  </label>
                ))}
              </div>
            )}
            <label>Capo (0 = none)</label>
            <input type="number" min="0" max="10" aria-label="Capo position" value={tabConfig.capo} onChange={event => {
              const value = Number(event.target.value)
              if (Number.isInteger(value) && value >= 0 && value <= 10 && value <= tabConfig.maxFret) {
                updateTrackTabSettings({ capo: value })
              }
            }} />
            <label>Maximum fret</label>
            <input type="number" min={tabConfig.capo} max="36" aria-label="Maximum guitar fret" value={tabConfig.maxFret} onChange={event => {
              const value = Number(event.target.value)
              if (Number.isInteger(value) && value >= tabConfig.capo && value <= 36) {
                updateTrackTabSettings({ maxFret: value, preferredFret: Math.min(activeTrack.preferredFret ?? 5, value) })
              }
            }} />
            <label>Preferred hand position</label>
            <input type="number" min={tabConfig.capo} max={tabConfig.maxFret} aria-label="Preferred fretboard position" value={tabConfig.preferredFret} onChange={event => {
              const value = Number(event.target.value)
              if (Number.isInteger(value) && value >= tabConfig.capo && value <= tabConfig.maxFret) {
                updateTrackTabSettings({ preferredFret: value })
              }
            }} />
            <label>Fingering difficulty</label>
            <select aria-label="Fingering difficulty" value={activeTrack.fingeringDifficulty ?? 'intermediate'} onChange={event => {
              updateTrackTabSettings({ fingeringDifficulty: event.target.value })
            }}>
              <option value="beginner">Beginner</option>
              <option value="intermediate">Intermediate</option>
              <option value="advanced">Advanced</option>
            </select>
            <details className="fingering-weights">
              <summary>Optimization weights</summary>
              {Object.entries(FINGERING_WEIGHT_LABELS).map(([key, label]) => {
                const profileWeight = FINGERING_PROFILES[activeTrack.fingeringDifficulty ?? 'intermediate']?.weights[key]
                const value = activeTrack.fingeringWeights?.[key] ?? profileWeight ?? DEFAULT_FINGERING_WEIGHTS[key]
                return <label className="weight-control" key={key}>
                  {label}
                  <input type="range" min="0" max="3" step="0.1" value={value} aria-label={`${label} weight`} onChange={event => {
                    updateTrackTabSettings({
                      fingeringWeights: { ...activeTrack.fingeringWeights, [key]: Number(event.target.value) }
                    })
                  }} />
                </label>
              })}
            </details>
            <label>Maximum simultaneous notes</label>
            <input type="number" min="1" max={tabConfig.tuning.length} aria-label="Maximum simultaneous notes" value={Math.min(tabConfig.maxSimultaneousNotes, tabConfig.tuning.length)} onChange={event => {
              const value = Number(event.target.value)
              if (Number.isInteger(value) && value >= 1 && value <= tabConfig.tuning.length) {
                updateTrackTabSettings({ maxSimultaneousNotes: value })
              }
            }} />
            <label>Available strings</label>
            <div className="string-toggles">
              {tabConfig.tuning.map((pitch, index) => {
                const string = index + 1
                return <label key={string} title={`String ${string}, open MIDI ${pitch}`}>
                  <input
                    type="checkbox"
                    checked={tabConfig.enabledStrings.includes(string)}
                    aria-label={`Enable string ${string}`}
                    onChange={event => {
                      const enabledStrings = event.target.checked
                        ? [...tabConfig.enabledStrings, string]
                        : tabConfig.enabledStrings.filter(item => item !== string)
                      updateTrackTabSettings({ enabledStrings })
                    }}
                  />
                  {string}
                </label>
              })}
            </div>
            <label>Track volume</label>
            <input type="range" min="0" max="1" step="0.05" value={activeTrack.volume} onChange={event => updateTrack({ volume: Number(event.target.value) })} />
          </div>
        </aside>

        <main className="editor">
          <div className="transport">
            <button onClick={stopPlayback} title="Stop and return to the beginning" aria-label="Stop"><Icon name="stop" /></button>
            <button className="play" onClick={togglePlayback} title={playing ? 'Pause' : 'Play'} aria-label={playing ? 'Pause' : 'Play'}><Icon name={playing ? 'pause' : 'play'} /></button>
            <button onClick={() => seekToTick(0)} title="Seek to the beginning" aria-label="Seek to the beginning">|◀</button>
            <button onClick={() => seekToTick(timelineEndTick)} title="Seek to the end" aria-label="Seek to the end">▶|</button>
            <output className="time" aria-label="Playback position"><span>{String(Math.floor(position / PIANO_ROLL.ticksPerBar) + 1).padStart(2, '0')}</span><b>:{String(Math.floor((position % PIANO_ROLL.ticksPerBar) / 480) + 1).padStart(2, '0')}</b></output>
            <div className="tempo"><label>BPM</label><input type="number" min="1" max="1000" value={project.tempo} onChange={event => updateTempo(event.target.value)} /></div>
            <button className={`transport-action ${soundEnabled ? 'active' : ''}`} onClick={toggleAudio}>Audio</button>
            <button className={`transport-action ${metronomeEnabled ? 'active' : ''}`} onClick={toggleMetronome} title="Toggle metronome" aria-pressed={metronomeEnabled}>Metronome</button>
            <button className={`transport-action ${holdPositionOnPause ? 'active' : ''}`} onClick={() => setHoldPositionOnPause(value => !value)} title="Choose whether pausing holds the playhead position" aria-pressed={holdPositionOnPause}>
              Pause {holdPositionOnPause ? 'holds' : 'resets'}
            </button>
            <label className="transport-fret-limit">Max fret
              <input
                type="number"
                min={tabConfig.capo}
                max="36"
                value={fretCount}
                aria-label="Maximum fret for fingering"
                onChange={event => {
                  const value = Number(event.target.value)
                  if (Number.isInteger(value) && value >= tabConfig.capo && value <= 36) {
                    updateTrackTabSettings({ maxFret: value })
                  }
                }}
              />
            </label>
            <button className="transport-action" onClick={optimizeTrack} title="Optimize fingering for the whole track">Optimize fingering</button>
            <button className="transport-action" onClick={autoArrangeSelection} title="Arrange selected notes as playable guitar positions">Auto arrange</button>
          </div>
          <div className="ruler" ref={rulerRef} onClick={seekFromRuler} title="Click to move the playhead">
            <div
              className="ruler-content"
              style={{
                width: `${rulerLeftOffset + timelineBarCount * PIANO_ROLL.pixelsPerBar * horizontalZoom}px`,
                gridTemplateColumns: `${rulerLeftOffset}px max-content`
              }}
            >
              <div className="ruler-spacer" />
              <div className="ruler-scale" style={{
                width: `${timelineBarCount * PIANO_ROLL.pixelsPerBar * horizontalZoom}px`,
                gridTemplateColumns: `repeat(${timelineBarCount}, ${PIANO_ROLL.pixelsPerBar * horizontalZoom}px)`
              }}>
                {Array.from({ length: timelineBarCount }, (_, index) => <span key={index}>{index + 1}</span>)}
              </div>
              <div className="ruler-playhead" style={{
                left: `${rulerLeftOffset + tickToPixels(position, PIANO_ROLL.pixelsPerBar, horizontalZoom)}px`
              }} />
            </div>
          </div>
          {mode === 'Tablature' || mode === 'Score + Tab' ? <TabEditor notes={tabProjection.notes} tuning={tabConfig.tuning} warnings={tabProjection.warnings} selectedIds={selectedIds} setSelectedIds={setSelectedIds} position={position} bars={project.bars} horizontalZoom={horizontalZoom} setHorizontalZoom={setHorizontalZoom} onTimelineScroll={syncRulerScroll} /> : null}
          {mode === 'Fretboard' ? <Fretboard track={{ ...activeTrack, notes: tabProjection.notes }} tuning={tabConfig.tuning} capo={tabConfig.capo} enabledStrings={tabConfig.enabledStrings} fretCount={fretCount} setFretCount={value => updateTrackTabSettings({ maxFret: value })} addNote={addNote} /> : null}
          {mode === 'Piano Roll' ? <PianoRoll track={activeTrack} selectedIds={selectedIds} setSelectedIds={setSelectedIds} position={position} bars={project.bars} horizontalZoom={horizontalZoom} setHorizontalZoom={setHorizontalZoom} onAddNote={addPianoNote} onCommitNotes={notes => updateTrack({ notes })} onPreviewPitch={previewPitch} onTimelineScroll={syncRulerScroll} /> : null}
          {mode === 'Notation' || mode === 'Score + Tab' ? <Notation track={activeTrack} /> : null}
          {mode === 'Chords' ? <ChordEditor chord={chord} /> : null}
        </main>

        <aside className="inspector">
          <div className="panel-heading"><span>INSPECTOR</span></div>
          <label>Selected notes</label><div className="value-box">{selectedIds.length ? `${selectedIds.length} selected` : 'None'}</div>
          {(mode === 'Tablature' || mode === 'Score + Tab') && selectedIds.length === 1 && (() => {
            const note = activeTrack.notes.find(item => item.id === selectedIds[0])
            if (!note) return null
            const options = guitarPositionCandidates(note.pitch, tabConfig)
            const currentPosition = `${note.string ?? ''}:${note.fret ?? ''}`
            return <>
              <label>Tab position</label>
              <select aria-label="Manual string and fret" value={currentPosition} onChange={event => {
                const [string, fret] = event.target.value.split(':').map(Number)
                try {
                  const positioned = setManualGuitarPosition(note, string, fret, tabConfig)
                  updateTrack({ notes: activeTrack.notes.map(item => item.id === note.id ? positioned : item) })
                } catch (error) {
                  notify(error.message)
                }
              }}>
                {!options.some(item => `${item.string}:${item.fret}` === currentPosition)
                  && <option value={currentPosition}>Unassigned</option>}
                {options.map(item => <option key={`${item.string}:${item.fret}`} value={`${item.string}:${item.fret}`}>
                  String {item.string}, fret {item.fret}
                </option>)}
              </select>
            </>
          })()}
          <label>Quick transpose</label>
          <div className="button-row"><button onClick={() => transpose(-12)}>-12</button><button onClick={() => transpose(-1)}>-1</button><button onClick={() => transpose(1)}>+1</button><button onClick={() => transpose(12)}>+12</button></div>
          <label>Selection</label>
          <button className="wide" onClick={duplicateSelected}><Icon name="copy" /> Duplicate</button>
          <button className="wide danger" onClick={deleteSelected}><Icon name="delete" /> Delete</button>
          <label>Track controls</label>
          <div className="button-row"><button className={activeTrack.muted ? 'active' : ''} onClick={() => updateTrack({ muted: !activeTrack.muted })}>Mute</button><button className={activeTrack.solo ? 'active' : ''} onClick={() => updateTrack({ solo: !activeTrack.solo })}>Solo</button></div>
        </aside>
      </div>
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}

function TabEditor({ notes, tuning, warnings, selectedIds, setSelectedIds, position, bars, horizontalZoom, setHorizontalZoom, onTimelineScroll }) {
  const scrollRef = useRef(null)
  const zoomRef = useRef(horizontalZoom)
  const measureWidth = PIANO_ROLL.pixelsPerBar * horizontalZoom
  const lastTick = Math.max(
    (bars ?? 8) * PIANO_ROLL.ticksPerBar,
    ...notes.map(note => note.start + note.duration)
  )
  const measureCount = Math.max(8, Math.ceil(lastTick / PIANO_ROLL.ticksPerBar))
  const canvasWidth = 56 + measureCount * measureWidth

  useEffect(() => {
    zoomRef.current = horizontalZoom
  }, [horizontalZoom])

  useEffect(() => {
    const container = scrollRef.current
    if (!container) return undefined

    const handleWheel = event => {
      const action = getPianoRollWheelAction(event)
      if (!action) return
      event.preventDefault()

      if (action.type === 'horizontal') {
        container.scrollLeft += action.delta
        return
      }

      const currentZoom = zoomRef.current
      const nextZoom = nextHorizontalZoom(currentZoom, action.delta)
      if (nextZoom === currentZoom) return

      const bounds = container.getBoundingClientRect()
      const viewportX = event.clientX - bounds.left
      const anchorX = (container.scrollLeft + viewportX - 32) / currentZoom
      zoomRef.current = nextZoom
      setHorizontalZoom(nextZoom)
      window.requestAnimationFrame(() => {
        container.scrollLeft = Math.max(0, anchorX * nextZoom - viewportX + 32)
      })
    }

    container.addEventListener('wheel', handleWheel, { passive: false })
    return () => container.removeEventListener('wheel', handleWheel)
  }, [setHorizontalZoom])

  return (
    <div className="tab-editor" ref={scrollRef} onScroll={event => onTimelineScroll(event.currentTarget.scrollLeft)}>
      {warnings.length > 0 && (
        <div className="tab-warning" role="status">
          {warningSummary(warnings)}
        </div>
      )}
      <div className="tab-canvas" style={{ width: `${canvasWidth}px` }}>
        <div className="tab-header"><span>S1|—{pitchName(tuning[0])}—</span>{Array.from({ length: measureCount }, (_, i) => <span key={i}>|</span>)}</div>
        {tuning.map((openPitch, stringIndex) => (
          <div className="tab-string" key={stringIndex}>
            <span className="string-label">{stringIndex + 1}:{pitchName(openPitch)}</span>
            <div className="string-line">
              {notes.filter(note => note.string === stringIndex + 1).map(note => (
                <button key={note.id} className={`tab-note ${selectedIds.includes(note.id) ? 'selected' : ''}`} style={{ left: `${tickToPixels(note.start, measureWidth)}px` }} onClick={() => setSelectedIds(prev => prev.includes(note.id) ? prev.filter(id => id !== note.id) : [...prev, note.id])}>{note.fret ?? 0}</button>
              ))}
            </div>
          </div>
        ))}
        <div className="barlines">{Array.from({ length: measureCount + 1 }, (_, i) => <span key={i} style={{ left: i * measureWidth }}>{i + 1}</span>)}</div>
        <div className="playhead" style={{ left: `${32 + tickToPixels(position, measureWidth)}px` }} />
      </div>
    </div>
  )
}

function Fretboard({ track, tuning, capo, enabledStrings, fretCount, setFretCount, addNote }) {
  return (
    <div className="fretboard-view">
      <div className="view-toolbar"><span>Fretboard</span><label>Frets <input type="number" min="1" max="36" value={fretCount} onChange={event => {
        const value = Number(event.target.value)
        if (Number.isInteger(value) && value >= 1 && value <= 36) setFretCount(value)
      }} /></label></div>
      <div className="fretboard">
        {tuning.map((openPitch, stringIndex) => (
          <div className="fret-row" key={stringIndex}>
            {Array.from({ length: fretCount - capo + 1 }, (_, fretOffset) => {
              const fret = fretOffset + capo
              const pitch = openPitch + fret
              const existing = track.notes.find(note => note.pitch === pitch)
              const enabled = enabledStrings.includes(stringIndex + 1)
              return <button key={fret} disabled={!enabled} className={`${existing ? 'existing' : ''} ${fret === capo ? 'open-string' : ''}`} onClick={() => addNote(pitch, stringIndex + 1, fret)}><span>{pitchName(pitch)}</span>{[3, 5, 7, 9, 12, 15, 17, 19, 21, 24].includes(fret) && <i />}</button>
            })}
          </div>
        ))}
      </div>
    </div>
  )
}

function PianoRoll({ track, selectedIds, setSelectedIds, position, bars, horizontalZoom, setHorizontalZoom, onAddNote, onCommitNotes, onPreviewPitch, onTimelineScroll }) {
  const [selectionBox, setSelectionBox] = useState(null)
  const [previewNotes, setPreviewNotes] = useState(null)
  const scrollRef = useRef(null)
  const gridRef = useRef(null)
  const dragRef = useRef(null)
  const selectionAnchorRef = useRef(null)
  const lastPointerUpTypeRef = useRef(null)
  const zoomRef = useRef(1)
  const notePitches = track.notes.map(note => note.pitch)
  const highestPitch = Math.min(127, Math.max(79, ...notePitches) + 12)
  const lowestPitch = Math.max(0, Math.min(32, ...notePitches) - 12)
  const pitches = Array.from({ length: highestPitch - lowestPitch + 1 }, (_, index) => highestPitch - index)
  const displayedNotes = previewNotes ?? track.notes
  const lastTick = Math.max((bars ?? 4) * PIANO_ROLL.ticksPerBar, ...displayedNotes.map(note => note.start + note.duration))
  const timelineWidth = Math.ceil(lastTick / PIANO_ROLL.ticksPerBar) * PIANO_ROLL.pixelsPerBar * horizontalZoom

  useEffect(() => {
    zoomRef.current = horizontalZoom
  }, [horizontalZoom])

  useEffect(() => {
    const container = scrollRef.current
    if (!container) return undefined

    const handleWheel = event => {
      const action = getPianoRollWheelAction(event)
      if (!action) return
      event.preventDefault()

      if (action.type === 'horizontal') {
        container.scrollLeft += action.delta
        return
      }

      if (action.type === 'zoom') {
        const currentZoom = zoomRef.current
        const nextZoom = nextHorizontalZoom(currentZoom, action.delta)
        if (nextZoom === currentZoom) return

        const bounds = container.getBoundingClientRect()
        const viewportX = event.clientX - bounds.left
        const anchorX = container.scrollLeft + viewportX - 66
        zoomRef.current = nextZoom
        setHorizontalZoom(nextZoom)
        window.requestAnimationFrame(() => {
          container.scrollLeft = Math.max(0, anchorX * nextZoom / currentZoom - viewportX + 66)
        })
      }
    }

    container.addEventListener('wheel', handleWheel, { passive: false })
    return () => container.removeEventListener('wheel', handleWheel)
  }, [setHorizontalZoom])

  const pointAt = event => {
    const bounds = gridRef.current.getBoundingClientRect()
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
  }
  const tickAtX = x => Math.max(0, snapPianoTick(
    x / (PIANO_ROLL.pixelsPerBar * horizontalZoom) * PIANO_ROLL.ticksPerBar
  ))
  const rawTickAtX = x => Math.max(0,
    x / (PIANO_ROLL.pixelsPerBar * horizontalZoom) * PIANO_ROLL.ticksPerBar
  )
  const pitchAtY = y => Math.max(0, Math.min(
    127,
    highestPitch - Math.floor(y / PIANO_ROLL.rowHeight)
  ))
  const centerNoteInView = note => {
    window.requestAnimationFrame(() => {
      const container = scrollRef.current
      if (!container) return
      const zoom = zoomRef.current
      const noteWidth = Math.max(
        12,
        note.duration / PIANO_ROLL.ticksPerBar * PIANO_ROLL.pixelsPerBar * zoom
      )
      const centerX = tickToPixels(note.start, PIANO_ROLL.pixelsPerBar, zoom) + noteWidth / 2
      const centerY = (highestPitch - note.pitch) * PIANO_ROLL.rowHeight + PIANO_ROLL.rowHeight / 2
      container.scrollLeft = Math.max(0, Math.min(
        container.scrollWidth - container.clientWidth,
        centerX - (container.clientWidth - 66) / 2
      ))
      container.scrollTop = Math.max(0, Math.min(
        container.scrollHeight - container.clientHeight,
        centerY - container.clientHeight / 2
      ))
    })
  }

  const recenterView = () => {
    if (!track.notes.length) return
    const container = scrollRef.current
    if (!container) return
    const centerX = container.scrollLeft + (container.clientWidth - 66) / 2
    const centerY = container.scrollTop + container.clientHeight / 2
    const nearest = track.notes.reduce((best, note) => {
      const noteX = tickToPixels(note.start + note.duration / 2, PIANO_ROLL.pixelsPerBar, zoomRef.current)
      const noteY = (highestPitch - note.pitch) * PIANO_ROLL.rowHeight + PIANO_ROLL.rowHeight / 2
      const distance = Math.abs(noteX - centerX) + Math.abs(noteY - centerY)
      return distance < best.distance ? { note, distance } : best
    }, { note: track.notes[0], distance: Infinity }).note
    centerNoteInView(nearest)
  }

  const handlePointerDown = event => {
    if (event.button !== 0 || !gridRef.current) return
    lastPointerUpTypeRef.current = null
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const point = pointAt(event)
    const target = event.target instanceof Element ? event.target : null
    const noteElement = target?.closest('.piano-note')

    if (noteElement) {
      const note = track.notes.find(item => item.id === noteElement.dataset.noteId)
      if (!note) return

      const hasModifier = event.ctrlKey || event.metaKey
      const wasSelected = selectedIds.includes(note.id)
      const anchorId = selectionAnchorRef.current ?? selectedIds[selectedIds.length - 1] ?? note.id
      const rangeIds = event.shiftKey
        ? selectPianoNoteRange(track.notes, anchorId, note.id)
        : null
      const nextSelected = rangeIds
        ? hasModifier
          ? [...new Set([...selectedIds, ...rangeIds])]
          : rangeIds
        : hasModifier
          ? wasSelected
            ? selectedIds.filter(id => id !== note.id)
            : [...selectedIds, note.id]
          : wasSelected ? selectedIds : [note.id]
      setSelectedIds(nextSelected)
      if (!event.shiftKey) selectionAnchorRef.current = note.id
      setSelectionBox(null)
      setPreviewNotes(null)

      if (hasModifier && wasSelected && !event.shiftKey) {
        dragRef.current = { type: 'none', pointerId: event.pointerId }
        return
      }

      const noteBounds = noteElement.getBoundingClientRect()
      const noteX = event.clientX - noteBounds.left
      const edge = noteX <= 6 ? 'left' : noteBounds.width - noteX <= 6 ? 'right' : null
      dragRef.current = {
        type: edge ? 'resize' : 'move',
        pointerId: event.pointerId,
        startPoint: point,
        startTick: tickAtX(point.x),
        edgeTick: edge === 'left' ? note.start : note.start + note.duration,
        noteId: note.id,
        edge,
        originalNotes: track.notes,
        affectedIds: edge ? [note.id] : nextSelected,
        moved: false
      }
      return
    }

    if (event.detail >= 2) {
      const start = tickAtX(point.x)
      const previewNote = {
        id: `preview-${event.pointerId}`,
        start,
        duration: PIANO_ROLL.defaultNoteTicks,
        pitch: pitchAtY(point.y),
        string: null,
        fret: null,
        velocity: 96,
        articulation: 'normal'
      }
      dragRef.current = {
        type: 'create',
        pointerId: event.pointerId,
        startPoint: point,
        startTick: start,
        previewNote,
        finalNote: previewNote,
        originalNotes: track.notes,
        moved: false
      }
      setSelectedIds([])
      setSelectionBox(null)
      setPreviewNotes([...track.notes, previewNote])
      return
    }

    dragRef.current = {
      type: 'select',
      pointerId: event.pointerId,
      startPoint: point,
      originalNotes: track.notes,
      moved: false
    }
    setPreviewNotes(null)
    setSelectionBox({ left: point.x, top: point.y, width: 0, height: 0 })
  }

  const handlePointerMove = event => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId || drag.type === 'none' || !drag.startPoint) return

    const point = pointAt(event)
    const deltaX = point.x - drag.startPoint.x
    const deltaY = point.y - drag.startPoint.y
    if (!drag.moved && Math.abs(deltaX) < 4 && Math.abs(deltaY) < 4) return
    drag.moved = true

    if (drag.type === 'select') {
      setSelectionBox({
        left: Math.min(drag.startPoint.x, point.x),
        top: Math.min(drag.startPoint.y, point.y),
        width: Math.abs(deltaX),
        height: Math.abs(deltaY)
      })
      return
    }

    if (drag.type === 'create') {
      const end = tickAtX(point.x)
      const span = Math.abs(end - drag.startTick)
      const start = Math.min(end, drag.startTick)
      drag.finalNote = {
        ...drag.previewNote,
        start,
        duration: Math.max(PIANO_ROLL.minNoteTicks, span)
      }
      setPreviewNotes([...drag.originalNotes, drag.finalNote])
      return
    }

    if (drag.type === 'move') {
      const unsnapped = event.altKey && (event.ctrlKey || event.metaKey)
      const currentTick = unsnapped ? rawTickAtX(point.x) : tickAtX(point.x)
      const startingTick = unsnapped ? rawTickAtX(drag.startPoint.x) : tickAtX(drag.startPoint.x)
      const rawDeltaTicks = currentTick - startingTick
      const deltaPitch = Math.round(-deltaY / PIANO_ROLL.rowHeight)
      const { deltaTicks, deltaPitch: constrainedPitch } = constrainPianoMove(
        rawDeltaTicks,
        deltaPitch,
        { ctrlKey: !event.altKey && event.ctrlKey, metaKey: !event.altKey && event.metaKey, shiftKey: event.shiftKey }
      )
      drag.finalNotes = movePianoNotes(
        drag.originalNotes,
        drag.affectedIds,
        deltaTicks,
        constrainedPitch
      )
    } else {
      const deltaTicks = tickAtX(point.x) - snapPianoTick(drag.edgeTick)
      drag.finalNotes = drag.originalNotes.map(note => note.id === drag.noteId
        ? resizePianoNote(note, drag.edge, deltaTicks)
        : note)
    }
    setPreviewNotes(drag.finalNotes)
  }

  const handlePointerUp = event => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return

    if (drag.type === 'select') {
      setSelectedIds(drag.moved
        ? selectPianoNotes(drag.originalNotes, highestPitch, horizontalZoom, {
            left: drag.startPoint.x,
            top: drag.startPoint.y,
            right: pointAt(event).x,
            bottom: pointAt(event).y
          })
        : [])
    } else if (drag.type === 'create') {
      const note = drag.finalNote ?? drag.previewNote
      const duration = drag.moved ? note.duration : PIANO_ROLL.defaultNoteTicks
      onAddNote(note.pitch, note.start, duration)
      centerNoteInView({ ...note, duration })
    } else if ((drag.type === 'move' || drag.type === 'resize') && drag.moved && drag.finalNotes) {
      const changed = drag.finalNotes.some((note, index) => {
        const original = drag.originalNotes[index]
        return note.start !== original.start || note.duration !== original.duration || note.pitch !== original.pitch
      })
      if (changed) onCommitNotes(drag.finalNotes)
    }

    lastPointerUpTypeRef.current = drag.type
    dragRef.current = null
    setPreviewNotes(null)
    setSelectionBox(null)
  }

  const handleDoubleClick = event => {
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('.piano-note')) return
    event.preventDefault()
    if (lastPointerUpTypeRef.current === 'create') {
      lastPointerUpTypeRef.current = null
      return
    }
    const point = pointAt(event)
    const note = {
      start: tickAtX(point.x),
      pitch: pitchAtY(point.y),
      duration: PIANO_ROLL.defaultNoteTicks
    }
    onAddNote(note.pitch, note.start, note.duration)
    centerNoteInView(note)
    lastPointerUpTypeRef.current = null
  }

  const handlePointerCancel = event => {
    if (dragRef.current?.pointerId !== event.pointerId) return
    dragRef.current = null
    setPreviewNotes(null)
    setSelectionBox(null)
  }

  return (
    <div className="piano-roll-view">
      <div className="piano-roll-toolbar">
        <button type="button" onClick={recenterView} disabled={!track.notes.length}>Recenter View</button>
      </div>
      <div className="piano-roll" ref={scrollRef} onScroll={event => onTimelineScroll(event.currentTarget.scrollLeft)}>
        <div className="keys">{pitches.map(pitch => (
          <button
            type="button"
            key={pitch}
            className={`piano-key ${[1, 3, 6, 8, 10].includes(pitch % 12) ? 'black-key' : ''}`}
            aria-label={`Play ${pitchName(pitch)}`}
            title={`Play ${pitchName(pitch)}`}
            onClick={() => onPreviewPitch(pitch)}
          >{pitchName(pitch)}</button>
        ))}</div>
        <div className="roll-scroller">
          <div
            className="roll-grid"
            ref={gridRef}
            style={{ width: `${timelineWidth}px`, height: `${pitches.length * PIANO_ROLL.rowHeight}px`, backgroundSize: `${48 * horizontalZoom}px 100%` }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onDoubleClick={handleDoubleClick}
          >
            {pitches.map(pitch => <div key={pitch} className="roll-row" style={{ width: `${timelineWidth}px` }} />)}
            {displayedNotes.map(note => (
              <button
                key={note.id}
                type="button"
                data-note-id={note.id}
                title={`${pitchName(note.pitch)} at tick ${note.start}`}
                aria-label={`${pitchName(note.pitch)} note`}
                aria-pressed={selectedIds.includes(note.id)}
                className={`piano-note ${selectedIds.includes(note.id) ? 'selected' : ''}`}
                style={{
                  left: `${tickToPixels(note.start, PIANO_ROLL.pixelsPerBar, horizontalZoom)}px`,
                  top: `${(highestPitch - note.pitch) * PIANO_ROLL.rowHeight}px`,
                  width: `${Math.max(12, note.duration / PIANO_ROLL.ticksPerBar * PIANO_ROLL.pixelsPerBar * horizontalZoom)}px`
                }}
                onClick={event => {
                  if (event.detail === 0) setSelectedIds([note.id])
                }}
              />
            ))}
            {selectionBox && <div className="selection-box" style={selectionBox} />}
            <div className="playhead" style={{ left: `${tickToPixels(position, PIANO_ROLL.pixelsPerBar, horizontalZoom)}px` }} />
          </div>
        </div>
      </div>
    </div>
  )
}

function Notation({ track }) {
  const rows = track.notes.slice(0, 16)
  return (
    <div className="notation-view">
      <div className="staff">
        <div className="clef">𝄞</div>
        {rows.map((note, index) => <div key={note.id} className="staff-note" style={{ left: `${90 + index * 68}px`, top: `${58 - ((note.pitch - 60) * 4)}px` }}><span /><i /></div>)}
        {Array.from({ length: 5 }, (_, i) => <div key={i} className="staff-line" style={{ top: `${50 + i * 12}px` }} />)}
        {Array.from({ length: 9 }, (_, i) => <div key={i} className="measure-line" style={{ left: `${75 + i * 260}px` }} />)}
      </div>
    </div>
  )
}

function ChordEditor({ chord }) {
  const [root, setRoot] = useState('C')
  return (
    <div className="chord-view">
      <div className="chord-builder">
        <h2>Chord Builder</h2>
        <div className="chord-name">{chord.name}</div>
        <div className="chord-controls"><select value={root} onChange={event => setRoot(event.target.value)}>{['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].map(note => <option key={note}>{note}</option>)}</select><select><option>Major</option><option>Minor</option><option>7th</option><option>Major 7th</option><option>Suspended</option></select></div>
        <div className="chord-diagram">{[1, 2, 3, 4, 5, 6].map(string => <div key={string}>{Array.from({ length: 5 }, (_, fret) => <i key={fret} className={fret === (string === 2 ? 1 : 0) ? 'dot' : ''} />)}</div>)}</div>
      </div>
    </div>
  )
}

export default App
