import { app, BrowserWindow, ipcMain, dialog } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#101216',
    webPreferences: { contextIsolation: true, preload: path.join(__dirname, 'preload.js') }
  })
  const contents = win.webContents
  win.once('ready-to-show', () => {
    console.info('[main] Renderer first frame ready; showing window')
    win.show()
  })
  contents.on('did-fail-load', (_event, code, description, url) => {
    console.error(`[renderer] Failed to load ${url} (${code}): ${description}`)
  })
  contents.on('render-process-gone', (_event, details) => {
    console.error(`[renderer] Process exited: ${details.reason} (exit code ${details.exitCode})`)
  })
  contents.on('console-message', (_event, details) => {
    if (details.level >= 2) console.error(`[renderer console] ${details.message} (${details.sourceId}:${details.lineNumber})`)
  })
  contents.on('did-finish-load', () => {
    console.info(`[renderer] Loaded ${contents.getURL()}`)
  })
  const load = app.isPackaged
    ? win.loadFile(path.join(__dirname, '../dist/index.html'))
    : win.loadURL('http://localhost:5173')
  load.catch(error => console.error('[renderer] Window load failed:', error))
  return win
}

app.whenReady().then(() => {
  console.info('[main] GPU feature status:', app.getGPUFeatureStatus())
  try {
    createWindow()
  } catch (error) {
    console.error('[main] Failed to create application window:', error)
    app.quit()
    throw error
  }
}).catch(error => {
  console.error('[main] Application startup failed:', error)
  app.quit()
})

process.on('uncaughtException', error => {
  console.error('[main] Uncaught exception:', error)
})
process.on('unhandledRejection', error => {
  console.error('[main] Unhandled rejection:', error)
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    try {
      createWindow()
    } catch (error) {
      console.error('[main] Failed to recreate application window:', error)
    }
  }
})
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

ipcMain.handle('project:open', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog({ filters: [{ name: 'Guitar Workstation', extensions: ['gws'] }], properties: ['openFile'] })
  if (canceled) return null
  return { path: filePaths[0], text: await readFile(filePaths[0], 'utf8') }
})

ipcMain.handle('project:save', async (_event, text) => {
  const { canceled, filePath } = await dialog.showSaveDialog({ defaultPath: 'untitled.gws', filters: [{ name: 'Guitar Workstation', extensions: ['gws'] }] })
  if (canceled) return null
  await writeFile(filePath, text, 'utf8')
  return filePath
})

ipcMain.handle('midi:open', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog({ filters: [{ name: 'MIDI', extensions: ['mid', 'midi'] }], properties: ['openFile'] })
  if (canceled) return null
  const buffer = await readFile(filePaths[0])
  return { path: filePaths[0], bytes: [...buffer] }
})

ipcMain.handle('midi:save', async (_event, bytes) => {
  const { canceled, filePath } = await dialog.showSaveDialog({ defaultPath: 'composition.mid', filters: [{ name: 'MIDI', extensions: ['mid'] }] })
  if (canceled) return null
  await writeFile(filePath, Buffer.from(bytes))
  return filePath
})
