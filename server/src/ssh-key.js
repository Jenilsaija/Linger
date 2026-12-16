import { generateKeyPair, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';

const generate = promisify(generateKeyPair);
function uint32(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}
function field(value) {
  const bytes = Buffer.from(value);
  return Buffer.concat([uint32(bytes.length), bytes]);
}

// OpenSSH PROTOCOL.key, one Ed25519 key. The caller seals the private
// envelope with Linger's vault before persistence. No temporary files.
export async function generateSshKey(label) {
  const { privateKey } = await generate('ed25519');
  const jwk = privateKey.export({ format: 'jwk' });
  const publicBytes = Buffer.from(jwk.x, 'base64url');
  const seed = Buffer.from(jwk.d, 'base64url');
  const comment = 'linger:' + label.replace(/[^a-zA-Z0-9_.-]/g, '_');
  const publicBlob = Buffer.concat([field('ssh-ed25519'), field(publicBytes)]);
  const check = randomBytes(4);
  const inner = Buffer.concat([check, check, publicBlob, field(Buffer.concat([seed, publicBytes])), field(comment)]);
  const padding = Buffer.from(Array.from({ length: (8 - inner.length % 8) % 8 }, (_, i) => i + 1));
  const envelope = Buffer.concat([
    Buffer.from('openssh-key-v1\0'), field('none'), field('none'), field(''), uint32(1),
    field(publicBlob), field(Buffer.concat([inner, padding])),
  ]);
  return {
    pub: 'ssh-ed25519 ' + publicBlob.toString('base64') + ' ' + comment,
    priv: '-----BEGIN OPENSSH PRIVATE KEY-----\n' + envelope.toString('base64').match(/.{1,70}/g).join('\n') +
      '\n-----END OPENSSH PRIVATE KEY-----\n',
  };
}
