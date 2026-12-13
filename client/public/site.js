// Public site behaviour: mobile menu, pricing (billing period + currency), contact form. No trackers, no third parties.
(() => {
  const API = document.querySelector('meta[name=linger-api]')?.content || ''; // set at build time for split hosting; empty = same host
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  // ---- mobile menu
  const burger = $('#burger'), menu = $('#menu');
  if (burger && menu) { const set = (o) => { menu.classList.toggle('open', o); burger.setAttribute('aria-expanded', String(o)); }; burger.onclick = () => set(!menu.classList.contains('open')); menu.addEventListener('click', (e) => e.target.closest('a') && set(false)); addEventListener('keydown', (e) => e.key === 'Escape' && set(false)); }

  // ---- pricing: per-month prices per currency (set by hand, not live FX). Yearly = 10 months for 12.
  const PRICE = { USD: { pro: 9, team: 19 }, EUR: { pro: 9, team: 18 }, GBP: { pro: 8, team: 16 }, INR: { pro: 749, team: 1499 }, CAD: { pro: 12, team: 25 }, AUD: { pro: 14, team: 28 }, JPY: { pro: 1400, team: 2900 }, BRL: { pro: 45, team: 95 } };
  const BY_REGION = { US: 'USD', GB: 'GBP', IN: 'INR', CA: 'CAD', AU: 'AUD', NZ: 'AUD', JP: 'JPY', BR: 'BRL', DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR', IE: 'EUR', PT: 'EUR', AT: 'EUR', BE: 'EUR', FI: 'EUR', GR: 'EUR' };
  const sel = $('#cur');
  if (sel) {
    let bill = 'monthly', cur = 'USD';
    try { cur = localStorage.getItem('kestrel.currency') || ''; } catch { /* storage blocked */ }
    if (!PRICE[cur]) { const reg = (navigator.language || 'en-US').split('-')[1]; cur = BY_REGION[(reg || '').toUpperCase()] || 'USD'; }
    const money = (n, c) => { const whole = c === 'INR' || c === 'JPY' || Number.isInteger(n); return new Intl.NumberFormat(navigator.language || 'en', { style: 'currency', currency: c, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(n); };
    const draw = () => {
      for (const k of ['pro', 'team']) { const m = PRICE[cur][k]; const v = bill === 'yearly' ? (cur === 'INR' || cur === 'JPY' ? Math.round(m * 10 / 12) : Math.round(m * 10 / 12 * 100) / 100) : m;
        $$(`[data-price="${k}"]`).forEach((e) => { e.textContent = money(v, cur); });
        $$(`[data-note="${k}"]`).forEach((e) => { e.textContent = bill === 'yearly' ? `${money(m * 10, cur)} billed yearly${k === 'team' ? ' per user' : ''}` : k === 'team' ? 'Billed monthly · from 3 users' : 'Billed monthly'; }); }
      $$('[data-price="free"]').forEach((e) => { e.textContent = money(0, cur); });
      $$('[data-bill]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.bill === bill)));
    };
    sel.value = cur; sel.onchange = () => { cur = sel.value; try { localStorage.setItem('kestrel.currency', cur); } catch { /* ignore */ } draw(); };
    $$('[data-bill]').forEach((b) => { b.onclick = () => { bill = b.dataset.bill; draw(); }; }); draw();
  }

  // ---- contact form
  const form = $('#cform');
  if (form) {
    const msg = $('#cmsg'), plan = $('#cp'), country = $('#cy');
    const q = new URLSearchParams(location.search).get('plan'); if (q && [...plan.options].some((o) => o.value === q)) plan.value = q;
    // Country names come from the browser in the visitor's own language.
    const CODES = 'AF AL DZ AD AO AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI KH CM CA CV CF TD CL CN CO KM CG CD CR CI HR CU CY CZ DK DJ DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GR GT GN GW GY HT HN HK HU IS IN ID IR IQ IE IL IT JM JP JO KZ KE KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MR MU MX MD MC MN ME MA MZ MM NA NP NL NZ NI NE NG MK NO OM PK PA PG PY PE PH PL PT PR QA RO RU RW SA SN RS SC SL SG SK SI SO ZA KR SS ES LK SD SR SE CH SY TW TJ TZ TH TL TG TT TN TR TM UG UA AE GB US UY UZ VE VN YE ZM ZW'.split(' ');
    try { const dn = new Intl.DisplayNames([navigator.language || 'en'], { type: 'region' }); const opts = CODES.map((c) => [c, dn.of(c) || c]).sort((a, b) => a[1].localeCompare(b[1])); for (const [c, n] of opts) country.append(Object.assign(document.createElement('option'), { value: c, textContent: n }));
      const reg = ((navigator.language || '').split('-')[1] || '').toUpperCase(); if (CODES.includes(reg)) country.value = reg; } catch { /* older browser: leave blank */ }
    // Signed-in visitors don't retype their email: the server uses the account's address.
    const who = () => fetch(API + '/api/me', { credentials: 'include', signal: AbortSignal.timeout(6000) }).then((r) => (r.ok ? r.json() : null)).then((me) => { if (!me?.email) return; $('#cnameemail').hidden = true; $('#cconsent').hidden = true; const w = $('#cwho'); w.hidden = false; w.textContent = `You're signed in, so we'll reply to ${me.email}.`; form.dataset.signed = '1'; $('#cn').required = false; $('#ce').required = false; }).catch(() => {});
    if (document.readyState === 'complete') who(); else addEventListener('load', who); // after load: an early fetch can stall behind the page's own font requests
    form.onsubmit = async (e) => {
      e.preventDefault(); msg.className = 'msg'; msg.textContent = ''; const b = form.querySelector('button[type=submit]'); const fd = new FormData(form);
      const body = { name: fd.get('name') || '', email: fd.get('email') || '', company: fd.get('company') || '', plan: fd.get('plan'), seats: fd.get('seats') || '', country: fd.get('country') || '', message: fd.get('message') || '', website: fd.get('website') || '', consent: !!fd.get('consent') };
      b.disabled = true; b.textContent = 'Sending…';
      try { const r = await fetch(API + '/api/contact', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
        form.hidden = true; $('#cdone').hidden = false; $('#cdonet').textContent = form.dataset.signed ? "We'll reply to the email on your account." : `We'll reply to ${body.email}.`; scrollTo({ top: 0, behavior: 'smooth' });
      } catch (x) { msg.className = 'msg err'; msg.textContent = x.message; b.disabled = false; b.textContent = 'Send message'; }
    };
  }

  // ---- install page: pick the tab for this device, and offer one-tap install where the browser supports it
  const tabs = $$('.dev-tabs [data-dev]');
  if (tabs.length) {
    const ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const guess = ios ? 'ios' : /Android/.test(ua) ? 'android' : /Mac/.test(navigator.platform) ? 'mac' : 'win';
    const pick = (d) => { tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.dev === d))); $$('.dev').forEach((p) => { p.hidden = p.dataset.panel !== d; }); };
    tabs.forEach((t) => { t.onclick = () => pick(t.dataset.dev); }); pick(guess);
    let ev = null; addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); ev = e; $('#inst-now').hidden = false; });
    const b = $('#inst-btn'); if (b) b.onclick = async () => { if (!ev) return; ev.prompt(); await ev.userChoice.catch(() => {}); ev = null; $('#inst-now').hidden = true; };
    addEventListener('appinstalled', () => { $('#inst-now').hidden = true; });
  }
})();
