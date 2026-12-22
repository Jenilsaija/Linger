// Vite plugin for the phone build: makes the SSH library work without Node. Used by vite.mobile.config.js and by test/phone-ssh.test.mjs,
// which runs the same bundle the phone gets against a real SSH server.
import { fileURLToPath } from 'node:url';
const RPC = fileURLToPath(new URL('./node_modules/vscode-jsonrpc/lib/', import.meta.url));
const STUBS = {
  // Only the events and cancellation parts are used; the rest of that package needs Node.
  'vscode-jsonrpc': `export { Emitter, Event } from ${JSON.stringify(RPC + 'events.js')}; export { CancellationToken, CancellationTokenSource } from ${JSON.stringify(RPC + 'cancellation.js')};`,
  stream: 'export class Duplex {} export class Readable {} export class Writable {} export default { Duplex, Readable, Writable };',
};
const lib = /dev-tunnels-ssh(-keys)?\/.*\.js$/;
export const browserSsh = () => ({ name: 'browser-ssh', enforce: 'pre',
  resolveId: (id) => (id in STUBS ? '\0stub:' + id : null),
  load: (id) => (id.startsWith('\0stub:') ? STUBS[id.slice(6)] : /dev-tunnels-ssh\/algorithms\/node\//.test(id) ? 'module.exports = {};' : null), // the WebCrypto versions are used instead
  transform(code, id) {
    if (!lib.test(id)) return null; let c = code.replace(/const enableFileIO = [^;]+;/, 'const enableFileIO = false;');
    if (/(^|[^_1.\w'"])Buffer\.(from|alloc|concat|isBuffer)/m.test(c)) c = c.replace(/^"use strict";/, '"use strict"; const { Buffer } = require("buffer");'); // Node has this as a global, phones do not
    return c === code ? null : { code: c, map: null };
  } });
