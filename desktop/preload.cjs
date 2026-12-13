'use strict';
// The only bridge between the UI and the system. It exposes a fixed set of functions; the UI never gets ipcRenderer, Node, or a path.
const { contextBridge, ipcRenderer } = require('electron');
const call = (ch, ...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch, cb) => { const h = (_e, ...a) => cb(...a); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };
contextBridge.exposeInMainWorld('linger', Object.freeze({
  info: () => call('app:info'),
  openShell: (shell, cols, rows) => call('session:shell', String(shell), { cols, rows }),
  openHost: (hostId, cols, rows) => call('session:host', String(hostId), { cols, rows }),
  write: (id, data) => ipcRenderer.send('session:write', String(id), String(data)),
  resize: (id, cols, rows) => ipcRenderer.send('session:resize', String(id), cols, rows),
  ack: (id, n) => ipcRenderer.send('session:ack', String(id), n),
  kill: (id) => ipcRenderer.send('session:kill', String(id)),
  onData: (cb) => on('pty:data', cb),
  onExit: (cb) => on('pty:exit', cb),
  hosts: Object.freeze({
    add: (profile, keyMode) => call('hosts:add', profile, String(keyMode)),
    update: (id, profile, keyMode) => call('hosts:update', String(id), profile, keyMode === undefined ? undefined : String(keyMode)),
    remove: (id) => call('hosts:remove', String(id)),
    forgetKey: (id) => call('hosts:forget', String(id)),
  }),
  cloud: Object.freeze({ open: () => call('cloud:open'), setUrl: (url) => call('cloud:set', String(url)) }),
  version: '0.1.0',
}));
