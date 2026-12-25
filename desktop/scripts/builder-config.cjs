'use strict';
// Packaging settings: the "build" part of package.json, plus signing for every platform whose certificate is present in the environment.
// Without certificates the result is the same unsigned preview as before. Which secrets to set: desktop/README.md, "Signing".
const { createPrivateKey, createPublicKey } = require('node:crypto');
const set = (s) => typeof s === 'string' && s.trim() !== '';

// The update key is an Ed25519 private key (PEM). Its public half goes into the app, which then accepts only updates signed with it.
function updateKey(pem) { const k = createPrivateKey(pem); if (k.asymmetricKeyType !== 'ed25519') throw new Error('LINGER_UPDATE_KEY must be an Ed25519 key'); return createPublicKey(k).export({ type: 'spki', format: 'der' }).toString('base64'); }

function config(env = process.env, base = require('../package.json').build) {
  const c = structuredClone(base); const linger = {};
  if (set(env.LINGER_UPDATE_KEY)) linger.updateKey = updateKey(env.LINGER_UPDATE_KEY);
  if (set(env.CSC_LINK)) { // Apple "Developer ID Application" certificate
    if (![env.APPLE_API_KEY, env.APPLE_API_KEY_ID, env.APPLE_API_ISSUER].every(set)) throw new Error('A signed Mac app must also be notarized: set APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER');
    delete c.mac.identity; Object.assign(c.mac, { forceCodeSigning: true, hardenedRuntime: true, notarize: true, entitlements: 'assets/entitlements.mac.plist', entitlementsInherit: 'assets/entitlements.mac.plist' }); linger.macSigned = true;
  }
  const azure = [env.AZURE_SIGN_ENDPOINT, env.AZURE_SIGN_ACCOUNT, env.AZURE_SIGN_PROFILE, env.AZURE_SIGN_PUBLISHER];
  if (azure.some(set)) { // Azure Trusted Signing; AZURE_TENANT_ID, AZURE_CLIENT_ID and AZURE_CLIENT_SECRET are read by the signing tool itself
    if (!azure.every(set)) throw new Error('Set all of AZURE_SIGN_ENDPOINT, AZURE_SIGN_ACCOUNT, AZURE_SIGN_PROFILE and AZURE_SIGN_PUBLISHER');
    c.win.azureSignOptions = { endpoint: env.AZURE_SIGN_ENDPOINT, codeSigningAccountName: env.AZURE_SIGN_ACCOUNT, certificateProfileName: env.AZURE_SIGN_PROFILE, publisherName: env.AZURE_SIGN_PUBLISHER }; c.win.forceCodeSigning = true;
  } else if (set(env.WIN_CSC_LINK)) c.win.forceCodeSigning = true; // a certificate file; the packager reads WIN_CSC_LINK and WIN_CSC_KEY_PASSWORD
  c.extraMetadata = { ...c.extraMetadata, linger }; return c;
}
module.exports = config();
Object.defineProperty(module.exports, 'make', { value: config, enumerable: false }); // for the tests; hidden from the packager, which refuses unknown settings
