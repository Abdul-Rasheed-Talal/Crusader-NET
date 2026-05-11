/**
 * CrusaderNet — Electron Main Process
 * 
 * Creates the application window, manages IPC communication between
 * the renderer (UI) and Node.js modules (tunnel, game finder, etc.)
 */

const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const { startTunnel, stopTunnel } = require('./tunnel/tunnel');
const { detectNat } = require('./tunnel/nat-detect');
const { findCrusader } = require('./game/finder');
const { launchCrusader } = require('./game/launcher');

// ─── Configuration ───

let LOBBY_URL = 'ws://localhost:3000';
let RELAY_URL = 'ws://localhost:4000';
const isDev = process.argv.includes('--dev');

try {
  const fs = require('fs');
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8'));
  const mode = process.env.MODE || cfg.mode || 'local';
  const urls = cfg[mode] || cfg.local;
  LOBBY_URL = urls.lobbyUrl;
  RELAY_URL = urls.relayUrl;
  console.log(`[CONFIG] Mode: ${mode} | Lobby: ${LOBBY_URL} | Relay: ${RELAY_URL}`);
} catch (e) {
  console.log('[CONFIG] No config.json found, using localhost defaults');
}

let mainWindow = null;

// ─── Create Window ───

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    title: 'CrusaderNet',
    frame: false,           // Custom titlebar
    transparent: false,
    backgroundColor: '#0d0d0d',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,       // Required for preload to use Node modules
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  if (isDev) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
    stopTunnel();
  });
}

// ─── App Lifecycle ───

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  stopTunnel();
  app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

// ─── IPC Handlers ───

// Window controls (for custom titlebar)
ipcMain.on('window:minimize', () => mainWindow?.minimize());
ipcMain.on('window:maximize', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
});
ipcMain.on('window:close', () => mainWindow?.close());

// Get server URLs
ipcMain.handle('config:get', () => ({
  lobbyUrl: LOBBY_URL,
  relayUrl: RELAY_URL,
}));

// Tunnel management
ipcMain.handle('tunnel:start', async (event, { relayHost, channelId }) => {
  try {
    const localPort = await startTunnel(relayHost, channelId);
    return { success: true, localPort };
  } catch (err) {
    console.error('[MAIN] Tunnel start failed:', err);
    return { success: false, error: err.message };
  }
});

ipcMain.handle('tunnel:stop', async () => {
  stopTunnel();
  return { success: true };
});

// NAT detection
ipcMain.handle('nat:detect', async () => {
  try {
    const result = await detectNat();
    return result;
  } catch (err) {
    console.error('[MAIN] NAT detection failed:', err);
    return { natType: 'unknown', error: err.message };
  }
});

// Game finder
ipcMain.handle('game:find', async () => {
  const gamePath = findCrusader();
  return { found: !!gamePath, path: gamePath };
});

// Game browse (manual selection)
ipcMain.handle('game:browse', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Locate Stronghold Crusader',
    filters: [
      { name: 'Executable', extensions: ['exe'] },
    ],
    properties: ['openFile'],
  });

  if (!result.canceled && result.filePaths.length > 0) {
    return { found: true, path: result.filePaths[0] };
  }
  return { found: false, path: null };
});

// Game launcher
ipcMain.handle('game:launch', async (event, path, options = {}) => {
  try {
    // Defensive check: if path is an object { gamePath }, extract it
    let targetPath = path;
    let targetOptions = options;
    
    if (typeof path === 'object' && path !== null && path.gamePath) {
      targetPath = path.gamePath;
    }

    if (typeof targetPath !== 'string') {
      throw new Error(`Invalid path: expected string, got ${typeof targetPath}`);
    }

    launchCrusader(targetPath, targetOptions);
    return { success: true };
  } catch (err) {
    console.error('[MAIN] Game launch failed:', err);
    return { success: false, error: err.message };
  }
});
