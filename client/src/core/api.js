// The website's calls to its own server. Pages and server are installed together, so the address is fixed here.
export const API = '/api/v1';
export async function api(path, method = 'GET', body) {
  const r = await fetch(API + path, { method, credentials: 'include', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || r.statusText), { status: r.status, needPasskey: !!j.needPasskey, hasPasskey: !!j.hasPasskey }); return j;
}
