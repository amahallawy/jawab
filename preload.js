'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  sendRequest: (requestId, spec) => ipcRenderer.invoke('send-request', { requestId, spec }),
  cancelRequest: (requestId) => ipcRenderer.invoke('cancel-request', { requestId }),
  pickFile: () => ipcRenderer.invoke('pick-file'),
  saveFile: (opts) => ipcRenderer.invoke('save-file', opts),
  openTextFile: () => ipcRenderer.invoke('open-text-file'),
  storeRead: (name) => ipcRenderer.invoke('store-read', name),
  storeWrite: (name, data) => ipcRenderer.invoke('store-write', { name, data }),
  openFeedback: () => ipcRenderer.invoke('open-feedback'),
  appInfo: () => ipcRenderer.invoke('app-info'),
  updateCheck: () => ipcRenderer.invoke('update-check'),
  updateDownload: () => ipcRenderer.invoke('update-download'),
  updateInstall: () => ipcRenderer.invoke('update-install'),
  practiceStart: () => ipcRenderer.invoke('practice-start'),
  setLanguage: (lang) => ipcRenderer.invoke('set-language', lang),
  onUpdateState: (cb) => { ipcRenderer.on('update-state', (_e, state) => { if (state && typeof state === 'object') cb(state); }); },
  onStoreChanged: (cb) => { ipcRenderer.on('store-changed', (_e, name) => { if (typeof name === 'string') cb(name); }); },
});
