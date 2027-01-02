'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('prismDesktop', {
  isDesktop: true,
  platform: process.platform,
  getVersion: () => ipcRenderer.invoke('desktop:version'),
  downloadAndInstall: (payload) => ipcRenderer.invoke('desktop:download-and-install', payload),
  openExternal: (url) => ipcRenderer.invoke('desktop:open-external', url),
  onDownloadProgress: (listener) => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on('desktop:download-progress', handler);
    return () => ipcRenderer.removeListener('desktop:download-progress', handler);
  },
});
