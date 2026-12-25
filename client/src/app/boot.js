// Opens the workspace for a signed-in person.
import { $ } from '../core/dom.js';
import { api } from '../core/api.js';
import { bootAppearance } from '../themes.js';
import { authScreen, signupScreen } from './auth.js';
import { panes, loadProfiles, addPane, show, newPane, localShell, setAccount } from './panes.js';
import { store, renderEmpty } from './empty.js';
import { fontsReady, applySettings } from './appearance.js';

export async function boot() {
  try { await api('/me'); } catch { return location.hash.startsWith('#invite=') ? signupScreen() : authScreen(); }
  await Promise.all([loadProfiles(), fontsReady()]); bootAppearance(applySettings); // sync this account's saved look (cached copy is already applied)
  const me = await api('/me'); setAccount(me); $('#new').title = localShell ? 'New pane (Ctrl+Shift+T)' : 'Connect to an SSH host'; $('#auth').hidden = true; $('#app').hidden = false; $('#admin').hidden = me.role !== 'admin';
  const running = await api('/panes'); if (running.some((x) => !x.exited)) store.set('resumed'); for (const info of running) addPane(info); // ended sessions stay visible so you can see why and reconnect
  const want = new URLSearchParams(location.search).get('pane'); if (want && panes.has(want)) show(want); if (want) history.replaceState(null, '', '/app');
  if (!panes.size) { if (localShell) await newPane(); else renderEmpty(); }
}
