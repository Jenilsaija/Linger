'use strict';
// Signs the update information (latest*.yml), which holds the checksum of every installer. Run after packaging, with LINGER_UPDATE_KEY set.
const fs = require('node:fs'), path = require('node:path'), { createPrivateKey, sign } = require('node:crypto');
const dir = process.argv[2] || path.join(__dirname, '..', 'dist'), pem = process.env.LINGER_UPDATE_KEY;
if (!pem?.trim()) { console.log('No update key is set, so the update information is not signed.'); process.exit(0); }
const files = fs.readdirSync(dir).filter((f) => /^latest.*\.yml$/.test(f)); if (!files.length) throw new Error('no latest*.yml in ' + dir);
for (const f of files) { fs.writeFileSync(path.join(dir, f + '.sig'), sign(null, fs.readFileSync(path.join(dir, f)), createPrivateKey(pem)).toString('base64') + '\n'); console.log('signed', f); }
