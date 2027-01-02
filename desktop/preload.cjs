'use strict';

const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame) {
  const config = ipcRenderer.sendSync('ui:config');
  if (config && (location.protocol === 'file:' || location.hostname === '127.0.0.1')) {
    contextBridge.exposeInMainWorld('sedirDesktop', {
      ...config,
      onUpdate: callback => { ipcRenderer.on('update:status', (_event, value) => callback(value)); },
      update: () => ipcRenderer.invoke('room:update'),
      savePref: (key, value) => ipcRenderer.send('ui:pref', key, value),
      ...(config.picker && {
        sources: () => ipcRenderer.invoke('screen:sources'),
        chooseSource: id => ipcRenderer.invoke('screen:choose', id),
      }),
      home: () => ipcRenderer.send('room:home'),
      setTheme: (value, mode) => ipcRenderer.send('ui:theme', value, mode),
      profile: name => ipcRenderer.invoke('fx:profile', name),
      localEffects: body => ipcRenderer.invoke('fx:local', body),
    });
  }
  // Yalnızca yerel başlatıcı sunucu, pano ve güncelleme işlemlerini yönetir.
  if (location.protocol === 'file:') {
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
  }
}
