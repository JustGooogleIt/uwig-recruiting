// Decision emails. The app writes them and lists recipients; exec send them from the club's own mailbox.
import React from 'react';
import { useApp } from '../app/store';
import { Badge, Button, Confirm, Empty, Icon, Section } from '../ui/kit';
import { fmtDateTime } from '../domain/time';
import { firstName, plural, useAtp } from './context';
import { BATCH_LABEL, DEFAULT_EMAILS } from './defaults';
import type { BatchKey } from './defaults';
import type { Applicant, Decision, Snapshot } from './types';
import { ROUNDS } from './types';

export interface Batch { key: BatchKey; all: { a: Applicant; d: Decision }[]; pending: { a: Applicant; d: Decision }[] }
export function batches(s: Snapshot): Batch[] {
  const out: Batch[] = [];
  for (const r of ROUNDS) for (const yes of [true, false]) {
    const all = s.decisions.filter(d => d.round === r && (yes ? d.decision === 'advance' || d.decision === 'accept' : d.decision === 'reject')).flatMap(d => {
      const a = s.applicants.find(x => x.id === d.applicantId);
      // Skip anyone whose situation has changed since (withdrew, or was added to the class after a decline).
      if (!a || a.outcome === 'withdrawn' || (!yes && a.outcome === 'accepted')) return [];
      return [{ a, d }];
    });
    if (all.length) out.push({ key: `${r}-${yes ? 'yes' : 'no'}` as BatchKey, all, pending: all.filter(x => !x.d.notifiedAt) });
  }
  return out;
}
export const pendingBatches = (s: Snapshot) => batches(s).filter(b => b.pending.length);

export function EmailsTab() {
  const { snap } = useAtp(); const list = batches(snap);
  const [sel, setSel] = React.useState<BatchKey | null>(null);
  const cur = list.find(b => b.key === sel) ?? list.find(b => b.pending.length) ?? list[list.length - 1];
  if (!cur) return <Empty title="No emails to send yet" icon="flag">Invitations and decline emails appear here after you close a round in Ranking.</Empty>;
  return <div className="atp-mail">
    <ul className="atp-batches">{list.map(b => <li key={b.key}><button className={cur.key === b.key ? 'on' : ''} aria-current={cur.key === b.key || undefined} onClick={() => setSel(b.key)}><span><strong>{BATCH_LABEL[b.key]}</strong><small>{plural(b.all.length, 'person', 'people')}</small></span>{b.pending.length ? <Badge tone="amber">{b.pending.length} to send</Badge> : <Badge tone="green">Sent</Badge>}</button></li>)}</ul>
    <Editor key={cur.key} b={cur} />
  </div>;
}

function Editor({ b }: { b: Batch }) {
  const { api, cycle, run, busy } = useAtp(); const { toast, tz } = useApp();
  const saved = cycle.emails[b.key] ?? DEFAULT_EMAILS[b.key];
  const [subject, setSubject] = React.useState(saved.subject), [body, setBody] = React.useState(saved.body), [confirm, setConfirm] = React.useState(false);
  const dirty = subject !== saved.subject || body !== saved.body, to = b.pending.length ? b.pending : b.all;
  const needsLink = body.includes('{booking_link}') && !cycle.bookingUrl;
  const fill = (t: string, name: string) => t.replace(/\{first_name\}/g, name).replace(/\{booking_link\}/g, cycle.bookingUrl ?? '{booking_link}');
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => toast({ text: `${what} copied.` }), () => toast({ text: 'Your browser blocked copying. Select the text and copy it instead.', tone: 'error' }));
  const csv = () => {
    // A leading = + - or @ would run as a formula in Excel.
    const cell = (s: string) => `"${(/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`;
    const rows = [['Email', 'First name', 'Full name', 'Subject', 'Message'], ...to.map(({ a }) => [a.email, firstName(a.name), a.name, fill(subject, firstName(a.name)), fill(body, firstName(a.name))])];
    const u = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })), l = document.createElement('a'); l.href = u; l.download = `${b.key}.csv`; l.click(); setTimeout(() => URL.revokeObjectURL(u), 1000);
  };
  return <Section title={BATCH_LABEL[b.key]} aside={b.pending.length ? undefined : <span className="muted small">Sent {fmtDateTime(b.all[0].d.notifiedAt, tz)}</span>} id="atp-mail">
    <div className="field"><label htmlFor="em-s">Subject</label><input id="em-s" className="input" value={subject} onChange={e => setSubject(e.target.value)} /></div>
    <div className="field"><label htmlFor="em-b">Message</label><textarea id="em-b" className="input atp-body" rows={13} value={body} onChange={e => setBody(e.target.value)} /><span className="field-hint">{'{first_name}'} and {'{booking_link}'} are filled in for you. A single BCC email says "there" in place of the name.</span></div>
    {dirty && <div className="row-end"><Button variant="ghost" onClick={() => { setSubject(saved.subject); setBody(saved.body); }}>Discard changes</Button><Button disabled={busy} onClick={() => run(() => api.updateCycle(cycle.id, { emails: { ...cycle.emails, [b.key]: { subject, body } } }), 'Email saved.')}>Save wording</Button></div>}
    {needsLink && <div className="callout warn"><Icon name="alert" /><div>This email needs a booking link. Add one in Setup, for example a Microsoft Bookings or Calendly page.</div></div>}
    <div className="atp-to"><h3>To {plural(to.length, 'person', 'people')}</h3><p className="selectable">{to.map(x => x.a.email).join('; ')}</p></div>
    <div className="atp-send"><Button icon="user" onClick={() => copy(to.map(x => x.a.email).join('; '), 'Addresses')}>Copy addresses for BCC</Button><Button icon="file" disabled={needsLink} onClick={() => copy(`${subject}\n\n${fill(body, 'there')}`, 'Email')}>Copy email</Button>
      {!api.demo && <Button icon="upload" disabled={needsLink} onClick={csv} title="For a Word or Outlook mail merge, so each person gets their own name">Download mail merge</Button>}
      {b.pending.length > 0 && <Button variant="primary" icon="check" disabled={busy} onClick={() => setConfirm(true)}>Mark as sent</Button>}</div>
    {confirm && <Confirm title="Have you sent this email?" confirmLabel="Yes, it's sent" onClose={() => setConfirm(false)} onConfirm={() => run(() => api.markNotified(b.pending.map(x => x.d.id)), 'Marked as sent.')} body={<p>This app doesn't send email. Marking {plural(b.pending.length, 'person', 'people')} as told also means this cut can no longer be undone.</p>} />}
  </Section>;
}
