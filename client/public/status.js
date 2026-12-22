(async () => {
  const $ = (s) => document.querySelector(s), el = (t, p, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
  const NAMES = { website: 'Website and sign-in', database: 'Accounts and saved servers', terminals: 'Terminal sessions' }, STATE = { investigating: 'Being worked on', maintenance: 'Maintenance', resolved: 'Solved' };
  const when = (t) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  async function load() {
    let s; try { const r = await fetch('/api/status', { cache: 'no-store', signal: AbortSignal.timeout(10000) }); if (!r.ok) throw 0; s = await r.json(); } catch { $('#st-now').textContent = 'The server is not answering right now.'; $('#st-now').className = 'st-now bad'; return; }
    const open = s.incidents.some((i) => i.state === 'investigating'); $('#st-now').textContent = !s.ok ? 'Part of Linger is not working. We have been told.' : open ? 'Running, with a known problem (see below).' : 'Everything is working.'; $('#st-now').className = 'st-now ' + (s.ok && !open ? 'good' : 'bad');
    $('#st-parts').replaceChildren(...Object.entries(s.parts).map(([k, ok]) => el('li', {}, el('span', { textContent: NAMES[k] || k }), el('b', { className: ok ? 'good' : 'bad', textContent: ok ? 'Working' : 'Not working' }))));
    const avg = s.days.length ? s.days.reduce((a, d) => a + d.up, 0) / s.days.length : null;
    $('#st-avg').textContent = avg === null ? 'Measuring has just started.' : `${avg.toFixed(2)}% over the last ${s.days.length} day${s.days.length === 1 ? '' : 's'}`;
    $('#st-days').setAttribute('aria-label', $('#st-avg').textContent); $('#st-days').replaceChildren(...s.days.map((d) => el('i', { className: d.up >= 99.5 ? 'g' : d.up >= 95 ? 'm' : 'b', title: `${d.day}: ${d.up}%` })));
    $('#st-inc').replaceChildren(...(s.incidents.length ? s.incidents.map((i) => el('div', { className: 'st-i' }, el('b', { textContent: i.title }), el('small', { textContent: `${STATE[i.state] || i.state} · ${when(i.updated_at)}` }), el('p', { textContent: i.body }))) : [el('p', { textContent: 'None in the last 30 days.' })]));
  }
  await load(); setInterval(load, 60000);
})();
