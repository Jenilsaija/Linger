// Signing in, signing up and the recovery codes shown once.
import { $, el, field } from '../core/dom.js';
import { api } from '../core/api.js';
import { startAuthentication, browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { boot } from './boot.js';

// ---------- auth screens (all dynamic text via textContent: no innerHTML)
const brand = () => el('div', { className: 'brand' }, Object.assign(el('img', { src: '/icons/v2/icon-192.png', width: 28, height: 28, alt: '' })), 'Linger');
function seg(active) {
  const a = el('button', { type: 'button', textContent: 'Sign in', className: active === 'in' ? 'on' : '' }), b = el('button', { type: 'button', textContent: 'Join with invite', className: active === 'up' ? 'on' : '' });
  a.onclick = authScreen; b.onclick = signupScreen; return el('div', { className: 'seg' }, a, b);
}
export function authScreen() {
  const box = $('#auth'); box.hidden = false; $('#app').hidden = true; box.replaceChildren();
  const err = el('div', { className: 'err', role: 'alert' });
  const [l1, i1] = field('Email', { type: 'email', autocomplete: 'username', inputMode: 'email', autocapitalize: 'off' });
  const [lp, ip] = field('Password (only if you set one)', { type: 'password', autocomplete: 'current-password' });
  const [l2, i2] = field('Authenticator code', { placeholder: '123456 or a recovery code', autocomplete: 'one-time-code', autocapitalize: 'off', spellcheck: false, maxLength: 20 });
  const go = el('button', { className: 'primary', textContent: 'Sign in', type: 'submit' });
  const form = el('form', {}, l1, i1, lp, ip, l2, i2, go); form.onsubmit = async (e) => { e.preventDefault(); go.disabled = true; try { await api('/login', 'POST', { email: i1.value, code: i2.value, password: ip.value || undefined }); boot(); } catch (x) { err.textContent = x.message; go.disabled = false; } };
  const card = el('div', { className: 'card' }, brand(), el('h2', { textContent: 'Welcome back' }), el('p', { className: 'sub', textContent: 'Sign in to your workspace.' }), seg('in'), form);
  if (browserSupportsWebAuthn()) {
    const pk = el('button', { className: 'ghost', type: 'button', textContent: 'Sign in with a passkey' });
    pk.onclick = async () => { try { const { opts, chId } = await api('/passkey/login/options', 'POST', {}); const response = await startAuthentication({ optionsJSON: opts }); await api('/passkey/login/verify', 'POST', { chId, response }); boot(); } catch (x) { err.textContent = x.message || 'Passkey sign-in failed'; } };
    card.append(el('div', { className: 'or', textContent: 'or' }), pk);
  }
  card.append(err, el('div', { className: 'back' }, el('a', { href: '/', textContent: '← Back to website' }))); box.append(card);
}
// Shown once, right after sign-up.
function codesScreen(codes, team) {
  const box = $('#auth'); const text = codes.join('\n'); const copy = el('button', { className: 'ghost', type: 'button', textContent: 'Copy' }), done = el('button', { className: 'primary', type: 'button', textContent: 'I have saved them' });
  copy.onclick = async () => { try { await navigator.clipboard.writeText(text); copy.textContent = 'Copied'; } catch { /* clipboard unavailable */ } }; done.onclick = () => boot();
  box.replaceChildren(el('div', { className: 'card' }, brand(), el('h2', { textContent: 'Save your recovery codes' }), el('p', { className: 'sub', textContent: `${team ? `You joined ${team}. ` : ''}If you lose your authenticator, one of these codes signs you in. Each works once. Keep them in a password manager; they are not shown again.` }), Object.assign(el('code', { className: 'secret', textContent: text }), { style: 'white-space:pre;display:block' }), copy, done));
}
export function signupScreen() {
  const box = $('#auth'); box.hidden = false; $('#app').hidden = true; box.replaceChildren(); const err = el('div', { className: 'err', role: 'alert' });
  const [l1, inv] = field('Invite code', { autocapitalize: 'off', spellcheck: false, value: /^#invite=([\w-]{20,60})$/.exec(location.hash)?.[1] || '' }); const step = el('div'); const start = el('button', { className: 'primary', textContent: 'Continue', type: 'submit' });
  const form = el('form', {}, l1, inv, start);
  form.onsubmit = async (e) => { e.preventDefault(); try {
    const s = await api('/signup/start', 'POST', { invite: inv.value.trim() }); const [l2, code] = field('Code from your authenticator', { placeholder: '123456', inputMode: 'numeric', maxLength: 6, autocomplete: 'one-time-code' });
    const fin = el('button', { className: 'primary', textContent: 'Create account', type: 'submit' }); const f2 = el('form', {}, l2, code, fin);
    f2.onsubmit = async (ev) => { ev.preventDefault(); try { const r = await api('/signup/finish', 'POST', { invite: inv.value.trim(), secret: s.secret, code: code.value }); history.replaceState(null, '', '/app'); codesScreen(r.recoveryCodes, r.team); } catch (x) { err.textContent = x.message; } };
    step.replaceChildren(el('p', { className: 'sub', textContent: `Add this key to an authenticator app for ${s.email}:` }), el('code', { className: 'secret', textContent: s.secret }), f2); form.hidden = true; err.textContent = '';
  } catch (x) { err.textContent = x.message; } };
  box.append(el('div', { className: 'card' }, brand(), el('h2', { textContent: 'Join Linger' }), el('p', { className: 'sub', textContent: 'Use the invite you were sent.' }), seg('up'), form, step, err));
}
