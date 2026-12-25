// One list of every session a person has, wherever it runs: open in this window, in the cloud, on this device, or on another computer.
// A session has one key, so something that is both open here and running in the cloud appears once.
//   here:      [{ key?, id, name, ended, place }]             tabs in this window
//   cloud:     [{ id, name }]                                 running on the Linger server
//   device:    [{ id, name }]                                 running on this device without a tab (opened from another device, for example)
//   computers: [{ id, name, sessions: null | [{ id, name, created }] }]   null: not connected to it yet, so its sessions are not known
// Returns [{ key, name, place, state: 'open' | 'running' | 'ended' | 'unknown', target }] — what is open here first, then by place and name.
export const keyOf = { cloud: (id) => 'c:' + id, device: (id) => 'd:' + id, computer: (computer, id) => `p:${computer}:${id}` };
const RANK = { open: 0, running: 1, unknown: 2, ended: 3 };

export function sessionList({ here = [], cloud = [], device = [], computers = [], places = {} }) {
  const all = new Map(), put = (s) => { if (!all.has(s.key)) all.set(s.key, s); }; const P = { cloud: 'Cloud', device: 'This device', ...places };
  for (const h of here) put({ key: h.key || 'h:' + h.id, name: h.name, place: h.place || P.device, state: h.ended ? 'ended' : 'open', target: { kind: 'here', id: h.id } });
  for (const s of cloud) put({ key: keyOf.cloud(s.id), name: s.name, place: P.cloud, state: 'running', target: { kind: 'cloud', id: s.id } });
  for (const s of device) put({ key: keyOf.device(s.id), name: s.name, place: P.device, state: 'running', target: { kind: 'device', id: s.id } });
  for (const c of computers) {
    if (!c.sessions) { put({ key: 'q:' + c.id, name: `Sessions on ${c.name}`, place: c.name, state: 'unknown', target: { kind: 'look', computer: c.id } }); continue; }
    for (const s of c.sessions) put({ key: keyOf.computer(c.id, s.id), name: s.name, place: c.name, state: 'running', created: s.created, target: { kind: 'computer', computer: c.id, id: s.id } });
  }
  return [...all.values()].sort((a, b) => RANK[a.state] - RANK[b.state] || a.place.localeCompare(b.place) || a.name.localeCompare(b.name));
}
// The small line under a session's name.
export const describe = (s) => ({ open: `open here · ${s.place}`, running: `running · ${s.place}`, ended: `ended · ${s.place}`, unknown: 'tap to connect and look' })[s.state] + (s.created && s.state === 'running' ? `, started ${new Date(s.created).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '');
export const osName = (p) => ({ windows: 'Windows', macos: 'Mac', linux: 'Linux', android: 'Android', ios: 'iPhone or iPad' })[p] || p;
