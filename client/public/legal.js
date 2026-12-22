// Fills in who runs this server. The operator sets it with KESTREL_OPERATOR_NAME, KESTREL_OPERATOR_ADDRESS and KESTREL_OPERATOR_LAW.
fetch('/api/site').then((r) => r.json()).then((s) => {
  for (const e of document.querySelectorAll('[data-op]')) if (s[e.dataset.op]) e.textContent = s[e.dataset.op];
  if (s.name && s.address && s.law) document.querySelector('#draft')?.remove();
}).catch(() => {});
