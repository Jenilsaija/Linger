// Prints which TLS settings a Remote Desktop server accepts, with the TLS library that runs this file (Node or Electron). Diagnosis only.
import net from 'node:net';
import tls from 'node:tls';
const [host = '127.0.0.1', port = '3389'] = process.argv.slice(2), HELLO = Buffer.from('030000130ee000000000000100080003000000', 'hex');
const attempt = (o) => new Promise((done) => {
  let step = 'connect'; const s = net.connect(+port, host); const end = (r) => { clearTimeout(t); s.destroy(); done(r); }, t = setTimeout(() => end(`timeout during ${step}`), 8000); s.on('error', (e) => end(`${e.code} during ${step}`)); s.on('close', () => end(`closed during ${step}`));
  s.on('connect', () => { step = 'first packet'; s.write(HELLO); }); s.once('data', (d) => { step = 'TLS'; const x = d.toString('hex'); if (o === null) return end('answer ' + x);
    const c = tls.connect({ socket: s, rejectUnauthorized: false, minVersion: 'TLSv1.2', ...o }); c.on('error', (e) => end(`${e.code || e.message} during TLS`)); c.on('secureConnect', () => { const k = c.getPeerX509Certificate(); end(`OK ${c.getProtocol()} ${c.getCipher().standardName} usage=${k.keyUsage} key=${k.publicKey.asymmetricKeyType} ${k.publicKey.asymmetricKeyDetails?.modulusLength || ''}`); }); });
});
console.log('--', process.versions.electron ? 'Electron ' + process.versions.electron : 'Node ' + process.versions.node); console.log('hello:', await attempt(null));
const only = { maxVersion: 'TLSv1.2' }; for (const [n, o] of [['default', {}], ['TLS 1.2', only], ['RSA, all', { ...only, ciphers: 'AES256-GCM-SHA384:AES128-GCM-SHA256:AES256-SHA:AES128-SHA' }], ...['AES256-GCM-SHA384', 'AES128-GCM-SHA256', 'AES256-SHA', 'AES128-SHA', 'AES128-SHA256', 'ECDHE-RSA-AES128-GCM-SHA256'].map((c) => [c, { ...only, ciphers: c }]), ['RSA, all, again', { ...only, ciphers: 'AES256-GCM-SHA384:AES128-GCM-SHA256:AES256-SHA:AES128-SHA' }]]) console.log(n.padEnd(28), await attempt(o).catch((e) => e.message));
process.exit();
