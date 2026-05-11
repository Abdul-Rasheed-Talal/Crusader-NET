/**
 * CrusaderNet — Preload Script
 * 
 * Secure bridge between the renderer (Chromium UI) and the main process (Node.js).
 * Exposes only the necessary APIs via contextBridge.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('crusaderNet', {
  // ─── Window Controls ───
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    maximize: () => ipcRenderer.send('window:maximize'),
    close: () => ipcRenderer.send('window:close'),
  },

  // ─── Configuration ───
  config: {
    get: () => ipcRenderer.invoke('config:get'),
  },

  // ─── Tunnel ───
  tunnel: {
    start: (relayHost, channelId) => ipcRenderer.invoke('tunnel:start', { relayHost, channelId }),
    stop: () => ipcRenderer.invoke('tunnel:stop'),
  },

  // ─── NAT Detection ───
  nat: {
    detect: () => ipcRenderer.invoke('nat:detect'),
  },

  // ─── Game ───
  game: {
    find: () => ipcRenderer.invoke('game:find'),
    browse: () => ipcRenderer.invoke('game:browse'),
    launch: (path, options = {}) => ipcRenderer.invoke('game:launch', path, options),
  },
});
