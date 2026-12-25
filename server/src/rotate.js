// Changing the master key. The server reads secrets with the current key or, during a change, with an old one (KESTREL_MASTER_KEY_OLD), and
// always writes with the current key. This goes through everything stored and writes it again with the current key.
const PLACES = [['users', 'totp_enc'], ['ssh_profiles', 'key_enc']];

export async function rotateSecrets({ db, vault, dry = false }) {
  const n = { current: 0, changed: 0, old: 0, unreadable: 0 };
  for (const [table, col] of PLACES) for (const r of await db.prepare(`SELECT id, ${col} v FROM ${table} WHERE ${col} IS NOT NULL`).all()) {
    if (vault.isCurrent(r.v)) { n.current++; continue; }
    let text; try { text = vault.open(r.v); } catch { n.unreadable++; continue; } if (dry) { n.old++; continue; }
    // Only if nobody replaced this secret in the meantime; a new one is already written with the current key.
    if ((await db.prepare(`UPDATE ${table} SET ${col}=? WHERE id=? AND ${col}=?`).run(vault.seal(text), r.id, r.v)).changes) n.changed++; else n.current++;
  }
  return n;
}
