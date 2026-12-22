// Plain-text email through the operator's own SMTP server. Without KESTREL_SMTP_URL nothing is sent and the features that would send
// email show the link on screen instead. Mail is best effort: a failure is logged without its contents and never breaks a request.
import nodemailer from 'nodemailer';

export const line = (s, max = 80) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').trim().slice(0, max); // names chosen by users end up in messages to other people

export function makeMail({ url = '', from = '', support = '', transport } = {}) {
  const t = transport || (url ? nodemailer.createTransport(url, { connectionTimeout: 15000, socketTimeout: 20000, disableFileAccess: true, disableUrlAccess: true }) : null);
  const on = !!(t && from);
  return {
    on, support,
    async send(to, subject, paragraphs) {
      if (!on || !to) return false;
      const text = [...paragraphs.filter(Boolean), 'Linger'].join('\n\n') + '\n';
      try { await t.sendMail({ from, to: { address: to, name: '' }, subject: line(subject, 150), text, ...(support ? { replyTo: support } : {}) }); return true; }
      catch (e) { console.error('email not sent:', e.code || 'error'); return false; }
    },
  };
}
