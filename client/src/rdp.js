import './report.js';
import { bootAppearance } from './themes.js'; bootAppearance();
import { mountDesktop } from './rdp-view.js';
const id = new URLSearchParams(location.search).get('host') || '';
const api = async (path, body) => { const r = await fetch('/api/v1' + path, { method: body ? 'POST' : 'GET', credentials: 'include', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (r.status === 401) location.href = '/app'; if (!r.ok) throw new Error(j.error || r.statusText); return j; };
const { profiles } = await api('/ssh/profiles'); const h = profiles.find((p) => p.id === id && p.proto === 'rdp');
if (!h) location.replace('/ssh'); else { document.title = `${h.name} | Linger`;
  mountDesktop(document.querySelector('#root'), { name: h.name, username: h.username, domain: h.domain, onClose: () => { location.href = '/ssh'; },
    start: async (allowPlain) => { const t = await api('/rdp/connect', { id, allowPlain }); return { ticket: t.ticket, destination: t.host, url: location.origin.replace(/^http/, 'ws') + '/ws/rdp' }; } }); }
