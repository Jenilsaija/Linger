// Encrypted copies of backups in S3-compatible storage (Amazon S3, Cloudflare R2, Backblaze B2, Wasabi, MinIO).
// The file is encrypted here, before it leaves: AES-256-GCM with KESTREL_BACKUP_KEY. The storage company sees only noise.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { closeSync, createReadStream, createWriteStream, openSync, readSync, renameSync, rmSync, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import http from 'node:http';
import https from 'node:https';

const MAGIC = Buffer.from('LINGERB1'), HEAD = MAGIC.length + 12, TAG = 16;
export function backupKey(text) { const k = Buffer.from(String(text || ''), 'base64'); if (k.length !== 32) throw new Error('KESTREL_BACKUP_KEY must be 32 bytes in base64 (openssl rand -base64 32)'); return k; }

export async function encryptFile(from, to, key) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(MAGIC);
  await pipeline(createReadStream(from), c, async function* (src) { yield Buffer.concat([MAGIC, iv]); yield* src; yield c.getAuthTag(); }, createWriteStream(to, { mode: 0o600 }));
}
// Nothing appears under the final name until the whole file has been checked, so a damaged or changed copy is never restored.
export async function decryptFile(from, to, key) {
  const size = statSync(from).size; if (size < HEAD + TAG) throw new Error('this is not a Linger backup');
  const fd = openSync(from, 'r'), head = Buffer.alloc(HEAD), tag = Buffer.alloc(TAG); try { readSync(fd, head, 0, HEAD, 0); readSync(fd, tag, 0, TAG, size - TAG); } finally { closeSync(fd); }
  if (!head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('this is not a Linger backup');
  const d = createDecipheriv('aes-256-gcm', key, head.subarray(MAGIC.length), { authTagLength: TAG }); d.setAAD(MAGIC); d.setAuthTag(tag); const part = to + '.part';
  try { if (size === HEAD + TAG) d.final(); else await pipeline(createReadStream(from, { start: HEAD, end: size - TAG - 1 }), d, createWriteStream(part, { mode: 0o600 })); renameSync(part, to); }
  catch (e) { rmSync(part, { force: true }); throw new Error(/authenticate/.test(e.message) ? 'wrong backup key, or the file is damaged' : e.message); }
}

const sha = (x) => createHash('sha256').update(x).digest('hex'), mac = (k, x) => createHmac('sha256', k).update(x).digest();
// AWS Signature Version 4. `headers` must hold everything that is signed, with lower-case names.
export function sign({ method, path, headers, region, keyId, secret, date, bodyHash }) {
  const names = Object.keys(headers).sort(), day = date.slice(0, 8), scope = `${day}/${region}/s3/aws4_request`;
  const request = [method, path, '', ...names.map((n) => `${n}:${String(headers[n]).trim()}`), '', names.join(';'), bodyHash].join('\n');
  const k = ['s3', 'aws4_request'].reduce(mac, mac(mac('AWS4' + secret, day), region));
  return `AWS4-HMAC-SHA256 Credential=${keyId}/${scope},SignedHeaders=${names.join(';')},Signature=${mac(k, `AWS4-HMAC-SHA256\n${date}\n${scope}\n${sha(request)}`).toString('hex')}`;
}
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export function settings(env = process.env) {
  const url = env.KESTREL_BACKUP_S3_URL; if (!url) return null; const u = new URL(url);
  if (u.protocol !== 'https:' && u.hostname !== '127.0.0.1') throw new Error('KESTREL_BACKUP_S3_URL must start with https://');
  const o = { url: u, region: env.KESTREL_BACKUP_S3_REGION || 'auto', keyId: env.KESTREL_BACKUP_S3_KEY_ID, secret: env.KESTREL_BACKUP_S3_SECRET, key: backupKey(env.KESTREL_BACKUP_KEY) };
  if (!o.keyId || !o.secret) throw new Error('KESTREL_BACKUP_S3_KEY_ID and KESTREL_BACKUP_S3_SECRET are required'); return o;
}
export async function upload(file, name, { url, region, keyId, secret }) {
  const h = createHash('sha256'); await pipeline(createReadStream(file), h); const bodyHash = h.digest('hex');
  const path = url.pathname.replace(/\/+$/, '').split('/').map((p) => enc(decodeURIComponent(p))).join('/') + '/' + enc(name), date = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const headers = { host: url.host, 'x-amz-content-sha256': bodyHash, 'x-amz-date': date }; const authorization = sign({ method: 'PUT', path, headers, region, keyId, secret, date, bodyHash });
  await new Promise((ok, no) => {
    const req = (url.protocol === 'https:' ? https : http).request({ method: 'PUT', hostname: url.hostname, port: url.port, path, headers: { ...headers, authorization, 'content-length': statSync(file).size }, timeout: 120000 }, (res) => {
      let body = ''; res.on('data', (d) => { if (body.length < 2000) body += d; }); res.on('end', () => (res.statusCode === 200 ? ok() : no(new Error(`the storage answered ${res.statusCode} ${/<Code>(\w+)/.exec(body)?.[1] || ''}`)))); });
    req.on('timeout', () => req.destroy(new Error('the storage did not answer'))); req.on('error', no); const f = createReadStream(file); f.on('error', (e) => req.destroy(e)); f.pipe(req);
  });
}
