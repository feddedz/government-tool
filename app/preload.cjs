const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gov', {
  /** Which keys are saved, as name → true. Key values never reach the page. */
  savedKeys: () => ipcRenderer.invoke('keys:saved'),
  saveKeys: (values) => ipcRenderer.invoke('keys:save', values),
});
