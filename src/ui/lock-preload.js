const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('lock', {
  submit: (data) => ipcRenderer.send('lock:submit', data),
  cancel: () => ipcRenderer.send('lock:cancel'),
  forgot: () => ipcRenderer.send('lock:forgot'),
  onInit: (fn) => ipcRenderer.on('lock:init', (_e, d) => fn(d)),
  onError: (fn) => ipcRenderer.on('lock:error', (_e, d) => fn(d))
});
