# Guitar Workstation

A desktop guitar composition workstation built with Electron, React, and Vite.

## Features

- Guitar tablature and Piano Roll switch between two views of the same note sequence
- Piano Roll supports moving/resizing notes, marquee and Shift-click range selection, Ctrl-drag horizontal-only and Shift-drag vertical-only movement, Ctrl+Alt-drag without grid snapping, double-click creation with auto-centering, piano-key audition, Delete/Ctrl+A/Tab note controls, Recenter View, vertical/two-finger scrolling, Shift+wheel horizontal scrolling, Ctrl+wheel/pinch horizontal zoom, and Ctrl+C/Ctrl+V
- Fretboard, chord, notation, and combined editing views
- Standard and alternate guitar tunings
- Shared MIDI-to-tab conversion considers all playable string/fret positions, overlapping notes, chord stretch, hand movement, preferred position, skill profile, string restrictions and capo; selected notes can be auto-arranged into playable positions
- Configurable standard/alternate/custom tunings (MIDI pitches ordered String 1, highest, to the lowest string), maximum fret, capo, simultaneous-note limit and optimization weights
- Tablature positions can be manually overridden; manual fingerings are retained across conversion and project save/reopen, unless explicitly recalculated
- Unplayable notes remain in the project with warnings instead of being silently dropped
- MIDI Type 0/1 import and Type 1 export for note, timing, velocity, tempo/time-signature maps, channels, and track data
- Track management, transposition, duplication, deletion, undo/redo, and playback preview
- Transport supports play/pause, stop, seek to start/end, click-to-seek ruler, a metronome, and configurable playhead retention on pause; playback stops at the project end
- Native `.gws` JSON project format
- Electron file dialogs on Windows/Linux
- Browser fallback for project and MIDI downloads

## Requirements

- Node.js 20 or later
- Windows or Linux

## Run

```powershell
npm install
npm run dev
```

In a second terminal:

```powershell
npm run electron
```

For browser-only development, open `http://localhost:5173`.

## Test and build

```powershell
npm test
npm run build
npm run package
```

Installable Windows/Linux packages are configured through Electron Builder.

## Project format

`.gws` files are UTF-8 JSON with format `Guitar Workstation`, a numeric `formatVersion`, project tempo/time signature, and tracks. Each track contains tuning, instrument, capo, fret range, enabled strings, fingering preferences, volume, mute/solo state, and notes with original MIDI pitch, start tick, duration, velocity, string/fret placement, placement source, and articulation. A manual placement is stored separately from the note's canonical pitch and is validated against the current tuning when loaded. The format is intentionally versioned; `public/example-project.gws` is a short three-note test example.

Tuning arrays list MIDI pitches from String 1 (highest) downward to the lowest-numbered pitch on the last string. Tablature uses physical fret numbers; capo positions restrict frets below the capo, while MIDI pitch remains `openStringMidi + physicalFret` so capo transposition is never applied twice.

Timing uses 480 ticks per quarter note. MIDI Type 0 and Type 1 files are imported; tempo and time-signature event maps are retained and exported. SMPTE-timed and Type 2 files are reported as unsupported. Imported PPQ timing is normalized to 480 ticks per quarter note.

## License

The software is licensed under the [PolyForm Noncommercial License 1.0.0](./LICENSE). No external audio or MIDI recordings are included.
