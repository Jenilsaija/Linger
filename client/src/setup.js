const base = (import.meta.env.VITE_API_BASE || '') + '/api/admin/setup';
const start = document.querySelector('#start');
const finish = document.querySelector('#finish');
const status = document.querySelector('#status');
const secret = document.querySelector('#secret');
let ticket;

async function request(path, body) {
  const response = await fetch(base + path, {
    credentials: 'include', cache: 'no-store',
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (response.status === 404) {
    location.replace('/app');
    return;
  }
  const data = await response.json().catch(() => null);
  if (!data) throw new Error(`Setup API returned an unexpected response (HTTP ${response.status}). Check the API deployment.`);
  if (!response.ok) throw new Error(data.error || 'Setup failed. Please try again.');
  return data;
}

async function submit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  button.disabled = true;
  status.textContent = '';
  try {
    const fields = Object.fromEntries(new FormData(form));
    if (form === start) {
      const result = await request('/start', fields);
      if (!result) return;
      ticket = result.ticket;
      secret.textContent = result.secret;
      document.querySelector('#account').textContent = fields.email;
      start.reset();
      start.hidden = true;
      finish.hidden = false;
      finish.elements.code.focus();
    } else if (await request('/finish', { ...fields, ticket })) {
      location.replace('/admin');
    }
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

start.onsubmit = finish.onsubmit = submit;
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
window.addEventListener('pagehide', () => {
  secret.textContent = '';
  ticket = undefined;
  finish.hidden = start.hidden = true;
  finish.reset();
  start.reset();
});
request('').then(data => {
  if (data?.available) {
    status.textContent = '';
    start.hidden = false;
  }
}).catch(error => {
  status.textContent = error instanceof TypeError
    ? 'Cannot reach the setup API. Check the API address and allowed origin.'
    : error.message;
});
