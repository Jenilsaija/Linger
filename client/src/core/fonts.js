// A terminal measures its letters once. If the web font arrives after that, the letters would be drawn at the wrong distance, so measure again.
// The same is true when the terminal is zoomed.
export function remeasure(term) { const f = term.options.fontFamily; term.options.fontFamily = 'monospace'; term.options.fontFamily = f; }
export function onFontsLoaded(terms, after = () => {}) {
  const again = () => setTimeout(() => { terms().forEach(remeasure); after(); }, 50);
  document.fonts?.ready.then(again); document.fonts?.addEventListener?.('loadingdone', again);
}
