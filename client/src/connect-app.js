// Opened by the Linger phone app in the phone's own browser: passkeys belong to this website, so this is where they work.
// The person uses their passkey, and the app gets a code that works once and only together with a secret the app kept (see server/src/routes-extra.js).
import { startAuthentication, browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { $, el } from './core/dom.js';
import { api } from './core/api.js';

const q = new URLSearchParams(location.hash.slice(1)), ask = { challenge: q.get('challenge') || '', state: q.get('state') || '', name: (q.get('name') || '').slice(0, 60), platform: q.get('platform') || '' }; const root = $('#root');
const BACK = `${q.get('app') === '2' ? 'app.linger.terminal' : 'in.sparktac.linger'}://signed-in`; // two fixed addresses, the second for phone apps before 0.4.1; a link can never send the code anywhere else
if (!/^[A-Za-z0-9_-]{43}$/.test(ask.challenge) || !/^[A-Za-z0-9_-]{16,64}$/.test(ask.state) || !['android', 'ios'].includes(ask.platform)) root.append(el('p', { textContent: 'Open this page from the Linger app: choose "Sign in with a passkey" there.' }));
else if (!browserSupportsWebAuthn()) root.append(el('p', { textContent: 'This browser does not support passkeys. Go back to the app and sign in with your email and authenticator code.' }));
else {
  const msg = el('div', { className: 'msg', role: 'status' }), go = el('button', { type: 'button', className: 'btn', textContent: 'Continue with a passkey' });
  go.onclick = async () => { go.disabled = true; msg.className = 'msg'; msg.textContent = ''; try { const { opts, chId } = await api('/passkey/login/options', 'POST', {}), response = await startAuthentication({ optionsJSON: opts }); const { code } = await api('/app/passkey/finish', 'POST', { chId, response, challenge: ask.challenge, name: ask.name, platform: ask.platform });
    const back = `${BACK}?${new URLSearchParams({ code, state: ask.state })}`; root.replaceChildren(el('p', { textContent: 'Done. Going back to the app…' }), el('div', { className: 'actions' }, el('a', { className: 'btn', id: 'back', href: back, textContent: 'Open the Linger app' }))); location.href = back;
  } catch (e) { msg.className = 'msg err'; msg.textContent = e.name === 'NotAllowedError' ? 'The passkey was not used. Try again.' : e.message || 'That did not work. Try again.'; go.disabled = false; } };
  root.append(el('p', {}, 'This signs in the Linger app on ', el('b', { textContent: ask.name || 'your phone' }), '. Continue only if you just started this in the app.'), el('div', { className: 'actions' }, go), msg, el('p', { className: 'desc', textContent: 'No passkey yet? Sign in with your authenticator code in the app, and add a passkey on the Account page of the website.' }));
}
