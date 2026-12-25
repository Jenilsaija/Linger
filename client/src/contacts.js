import './contacts.css';
import { bootAppearance } from './themes.js';
bootAppearance();

const $ = selector => document.querySelector(selector);
const filters = $('#filters');
const rows = $('#rows');
let page = 1, query = '', pending;

function element(tag, text, className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function submission(row) {
  const item = element('details', '', 'sect');
  const summary = element('summary', '');
  const sender = element('div', '', 'sender');
  sender.append(element('strong', row.name), element('span', row.email));
  const date = new Date(row.created_at);
  const time = element('time', date.toLocaleString());
  time.dateTime = date.toISOString();
  summary.append(sender, element('span', row.kind), element('b', row.status, row.status), time);
  const fields = element('dl', '');
  for (const [label, value] of [
    ['Company', row.company], ['Country', row.country], ['Seats', row.seats],
    ['Source', row.source === 'app' ? 'In app' : 'Website'], ['Admin note', row.note],
    ['User ID', row.user_id], ['Request ID', row.id],
  ]) fields.append(element('dt', label), element('dd', value || '—'));
  item.append(summary, element('p', row.message, 'message'), fields);
  return item;
}

async function load(target) {
  pending?.abort();
  pending = new AbortController();
  $('#prev').disabled = $('#next').disabled = true;
  $('#count').textContent = 'Loading…';
  rows.replaceChildren();
  try {
    const response = await fetch('/api/v1/admin/inquiries?page=' + target + '&' + query,
      { credentials: 'include', cache: 'no-store', signal: pending.signal });
    if (response.status === 403) return location.replace('/admin'); // asks for the passkey, or sends others on
    if (response.status === 401) return location.replace('/app');
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (target > 1 && !data.rows.length) return load(1);
    page = target;
    const offset = (page - 1) * data.size;
    rows.replaceChildren(...data.rows.map(submission));
    $('#notice').hidden = true;
    $('main').hidden = false;
    $('#count').textContent = data.total
      ? `${offset + 1}–${offset + data.rows.length} of ${data.total}`
      : query ? 'No matching submissions.' : 'No submissions yet.';
    $('#prev').disabled = page === 1;
    $('#next').disabled = offset + data.rows.length >= data.total;
  } catch (error) {
    if (error.name !== 'AbortError') {
      $('#notice').hidden = false;
      $('#notice').textContent = 'Could not load submissions. Reload to try again.';
      $('#count').textContent = '';
    }
  }
}

filters.onsubmit = event => {
  event.preventDefault();
  const params = new URLSearchParams(new FormData(filters));
  for (const key of ['q', 'status']) if (!params.get(key)) params.delete(key);
  query = params.toString();
  load(1);
};
filters.elements.status.onchange = () => filters.requestSubmit();
$('#prev').onclick = () => load(page - 1);
$('#next').onclick = () => load(page + 1);
window.addEventListener('pagehide', () => {
  pending?.abort();
  rows.replaceChildren();
  $('main').hidden = true;
});
window.addEventListener('pageshow', event => { if (event.persisted) load(page); });
load(1);
