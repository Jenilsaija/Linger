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
  leave: (id) => ipcRenderer.send('session:leave', String(id)), // close the tab; the session keeps running where it is
  onData: (cb) => on('pty:data', cb),
  onExit: (cb) => on('pty:exit', cb),
  onSnapshot: (cb) => on('pty:snapshot', cb), // the whole screen again, after attaching or reconnecting
  onSize: (cb) => on('pty:size', cb),
  onLost: (cb) => on('pty:lost', cb), // the other computer went away; its session may still be running
  onChanged: (cb) => { const a = on('sessions:changed', cb), b = on('cloud:changed', cb); return () => { a(); b(); }; },
  sessions: () => call('session:list'),
  adopt: (id) => call('session:adopt', String(id)),
  account: Object.freeze({ status: () => call('account:status'), login: (f) => call('account:login', { email: String(f.email), code: String(f.code), password: String(f.password || ''), name: String(f.name || '') }), logout: () => call('account:logout') }),
  share: Object.freeze({ set: (enable) => call('share:set', enable === true), forget: (ref) => call('share:forget', String(ref)), disconnect: () => call('share:disconnect') }),
  computers: Object.freeze({ info: (id, name) => call('computer:info', String(id), String(name)), open: (id, what, ref, cols, rows) => call('computer:open', String(id), String(what), String(ref), { cols, rows }) }),
  hosts: Object.freeze({
    add: (profile, keyMode) => call('hosts:add', profile, String(keyMode)),
    update: (id, profile, keyMode) => call('hosts:update', String(id), profile, keyMode === undefined ? undefined : String(keyMode)),
    remove: (id) => call('hosts:remove', String(id)),
    forgetKey: (id) => call('hosts:forget', String(id)),
  }),
  cloud: Object.freeze({ open: () => call('cloud:open'), setUrl: (url) => call('cloud:set', String(url)), list: () => call('cloud:list'), openHost: (id) => call('cloud:host', String(id)), openPane: (id) => call('cloud:pane', String(id)) }),
  rdp: Object.freeze({ connect: (where, id, plain) => call('rdp:connect', String(where), String(id), plain === true) }),
  updates: Object.freeze({ status: () => call('update:status'), check: () => call('update:check'), auto: (enable) => call('update:auto', enable === true), page: () => call('update:page'), install: () => call('update:install'), onChanged: (cb) => on('update:changed', cb) }),
}));
