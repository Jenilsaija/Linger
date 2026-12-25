// The few helpers every page uses. Text always goes through textContent, never innerHTML.
export const $ = (s) => document.querySelector(s);
export const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
export const field = (label, props) => { const i = el('input', props); const id = 'f' + Math.random().toString(36).slice(2, 7); i.id = id; return [el('label', { htmlFor: id, textContent: label }), i, i]; };
export function toast(msg) { if (msg === 'Copied') document.querySelectorAll('.toast.cp').forEach((x) => x.remove()); const t = el('div', { className: 'toast' + (msg === 'Copied' ? ' cp' : ''), role: 'status', textContent: msg }); document.body.append(t); setTimeout(() => t.remove(), 3200); }
