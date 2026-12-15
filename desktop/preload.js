'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tcBridge', {
	request: (method, path, body) => ipcRenderer.invoke('tc:request', { method, path, body }),
	nav: target => ipcRenderer.send('tc:nav', target),
});
