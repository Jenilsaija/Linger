// Why a session ended, in plain words, and what to do about it.
import { el, toast } from '../core/dom.js';
import { api } from '../core/api.js';
import { profiles, addPane, drop } from './panes.js';
import { updateSw } from './phone.js';

function tail(p) { const b = p.term.buffer.active; let out = ''; for (let i = Math.max(0, b.length - 60); i < b.length; i++) out += (b.getLine(i)?.translateToString(true) || '') + '\n'; return out; }
// Say in plain words why an SSH session probably ended, and what to do about it.
function whyEnded(p) {
  if (p.kind !== 'ssh') return null; const t = tail(p);
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(t)) return { kind: 'hostkey', msg: "This server's identity key is different from the one Linger remembered. That's normal if you reinstalled the server. It can also mean someone is intercepting the connection, so only continue if you know the server changed." };
  if (/Permission denied/i.test(t)) return { kind: 'auth', msg: "The server refused the sign-in. Check that this host's public key is in ~/.ssh/authorized_keys for that user, or that you typed the right password." };
  if (/timed out|No route to host|Connection refused|Could not resolve/i.test(t)) return { kind: 'net', msg: "Linger couldn't reach the server. Check the address and port, and that SSH is running and open to the internet." };
  if (/Connection (closed|reset)|broken pipe/i.test(t)) return { kind: 'drop', msg: 'The connection dropped. If the server was restarting, reconnecting usually works.' };
  return null;
}
export function showEnded(p) {
  if (p.host.querySelector('.ended')) return; p.ended = true; updateSw(); const can = p.kind === 'ssh' && p.profile && profiles.has(p.profile); const why = whyEnded(p);
  const bar = el('div', { className: 'ended', role: 'alert' }, el('div', { className: 'why' }, el('b', { textContent: why?.kind === 'hostkey' ? 'Server key changed' : why ? 'Couldn\'t stay connected' : 'This session has ended' }), ...(why ? [el('p', { textContent: why.msg })] : [])));
  const reconnect = async () => { const info = await api('/ssh/connect', 'POST', { id: p.profile }); addPane(info); try { await api('/panes/' + p.id, 'DELETE'); } catch { /* ignore */ } drop(p.id); };
  const acts = el('div', { className: 'acts' });
  if (why?.kind === 'hostkey' && can) { const t = el('button', { type: 'button', className: 'rc', textContent: 'I changed the server. Trust the new key' }); t.onclick = async () => { if (!confirm('Trust the new key for this server? Only do this if you reinstalled or rebuilt it yourself.')) return; t.disabled = true; try { await api(`/ssh/profiles/${p.profile}/forget-host-key`, 'POST', {}); await reconnect(); } catch (x) { toast(x.message); t.disabled = false; } }; acts.append(t); }
  else if (can) { const r = el('button', { type: 'button', className: 'rc', textContent: 'Reconnect' }); r.onclick = async () => { r.disabled = true; try { await reconnect(); } catch (x) { toast(x.message); r.disabled = false; } }; acts.append(r); }
  if (why?.kind === 'auth' || why?.kind === 'net') acts.append(Object.assign(el('a', { href: '/ssh', textContent: 'Edit host' }), { className: 'lnk' }));
  const c = el('button', { type: 'button', textContent: 'Close tab' }); c.onclick = async () => { try { await api('/panes/' + p.id, 'DELETE'); } catch { /* ignore */ } drop(p.id); }; acts.append(c); bar.append(acts); p.host.append(bar);
}
