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
  onStoreChanged: (cb) => { ipcRenderer.on('store-changed', (_e, name) => { if (typeof name === 'string') cb(name); }); },
});
