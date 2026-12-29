'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rooms', {
  start: () => ipcRenderer.invoke('host:start'),
  stop: () => ipcRenderer.invoke('host:stop'),
  paste: () => ipcRenderer.invoke('host:paste'),
  join: value => ipcRenderer.invoke('host:join', value),
  update: () => ipcRenderer.invoke('update:run'),
  onUpdate: callback => ipcRenderer.on('update:status', (_event, value) => callback(value)),
  saved: () => ipcRenderer.invoke('rooms:list'),
  forget: href => ipcRenderer.invoke('rooms:forget', href),
  onSaved: callback => ipcRenderer.on('rooms:list', (_event, value) => callback(value)),
  onStatus: callback => ipcRenderer.on('host:status', (_event, value) => callback(value)),
});
