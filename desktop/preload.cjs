'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rooms', {
  start: () => ipcRenderer.invoke('host:start'),
  stop: () => ipcRenderer.invoke('host:stop'),
  paste: () => ipcRenderer.invoke('host:paste'),
  join: value => ipcRenderer.invoke('host:join', value),
  onStatus: callback => ipcRenderer.on('host:status', (_event, value) => callback(value)),
});
