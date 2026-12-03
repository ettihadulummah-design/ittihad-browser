// UI ও মূল প্রসেসের মধ্যে নিরাপদ সেতু (ওয়েবসাইট এটি দেখতে পায় না)
const { contextBridge, ipcRenderer } = require('electron');

const listeners = ['state', 'downloads', 'panel', 'focus-address', 'find-open', 'find-result', 'fullscreen', 'cmd-bookmark', 'find-step', 'vault-locked', 'ov', 'omni-fill', 'omni-closed', 'bookmark-edit'];

contextBridge.exposeInMainWorld('ittihad', {
  cmd: (action, arg) => ipcRenderer.send('cmd', action, arg),
  get: (what) => ipcRenderer.invoke('get', what),
  do: (action, arg) => ipcRenderer.invoke('do', action, arg),
  on: (channel, fn) => {
    if (!listeners.includes(channel)) return;
    ipcRenderer.on(channel, (_e, data) => fn(data));
  }
});
