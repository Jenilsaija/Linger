// Sends crashes in the web interface to the operator's own server (admin page, "Errors"). Only the error itself: never what is on the screen.
let n = 0; const seen = new Set();
const send = (e, where) => {
  const message = String(e?.message || e || '').slice(0, 300), stack = String(e?.stack || where || '').slice(0, 2000);
  if (!message || /^(ResizeObserver loop|Script error)|Failed to fetch|NetworkError|Load failed|AbortError/.test(message) || /-extension:\/\//.test(stack) || seen.has(message) || ++n > 5) return; seen.add(message);
  fetch('/api/v1/client-error', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ page: location.pathname, message, stack }) }).catch(() => {});
};
addEventListener('error', (e) => { if (e.error || e.message) send(e.error || e.message, `${e.filename}:${e.lineno}`); });
addEventListener('unhandledrejection', (e) => { if (e.reason instanceof Error && e.reason.status === undefined) send(e.reason); }); // answers like "wrong code" carry a status and are not crashes
