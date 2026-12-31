import React from 'react';
import { useApp } from '../app/store';
import { Badge, Button, Confirm, Empty, Field, Icon, PageHead, Section, Select } from '../ui/kit';
import { parseCSV } from '../domain/imports';
import { addDays, dateKey, fmtDateTime, timeKey, todayKey, zonedToISO } from '../domain/time';
import { ApplyPage } from './apply';
import type { ApplyApi } from './apply';
import type { AtpApi, CycleInput, ImportRow } from './api';
import { plural, useAtp, useNames } from './context';
import { DEFAULT_QUESTIONS, DEFAULT_RUBRIC } from './defaults';
import { cycleOpen, rankRound } from './scoring';
import { ROUNDS, ROUND_LABEL } from './types';
import type { Cycle, Question, Round, Rubric, SetupSection } from './types';
import { applyLink } from './overview';

const DateTime = ({ id, value, onChange, tz, disabled }: { id: string; value: string; onChange: (iso: string) => void; tz: string; disabled?: boolean }) => {
  const d = dateKey(value, tz), t = timeKey(value, tz);
  return <div className="atp-dt"><input id={id} className="input" type="date" value={d} disabled={disabled} onChange={e => e.target.value && onChange(zonedToISO(e.target.value, t, tz))} /><input className="input" type="time" aria-label="Time" value={t} disabled={disabled} onChange={e => e.target.value && onChange(zonedToISO(d, e.target.value, tz))} /></div>;
};

export function NewCycle({ api, previous, onDone, onCancel }: { api: AtpApi; previous?: Cycle; onDone: (id: string) => void; onCancel?: () => void }) {
  const { tz, db, toast, me } = useApp(); const today = todayKey(tz);
  const [name, setName] = React.useState(''), [opens, setOpens] = React.useState(zonedToISO(today, '09:00', tz)), [closes, setCloses] = React.useState(zonedToISO(addDays(today, 10), '23:59', tz)), [size, setSize] = React.useState(previous?.targetSize ?? 20), [leads, setLeads] = React.useState<string[]>([me.id]), [busy, setBusy] = React.useState(false);
  const ok = name.trim() && closes > opens;
  const save = async () => { setBusy(true); try {
    onDone(await api.createCycle({ name: name.trim(), opensAt: opens, closesAt: closes, targetSize: size, reviewerIds: db.members.filter(m => m.role === 'exec' && m.active !== false).map(m => m.id), questions: previous?.questions ?? DEFAULT_QUESTIONS, resume: previous?.resume ?? 'required', rubric: previous?.rubric ?? DEFAULT_RUBRIC, roundWeights: previous?.roundWeights ?? { application: 1, technical: 1, behavioral: 1 }, adjustReaders: false, leadIds: leads, bookingUrl: undefined, emails: previous?.emails ?? {} }));
  } catch (e) { toast({ text: e instanceof Error ? e.message : 'Could not create the cycle.', tone: 'error' }); setBusy(false); } };
  return <div className="page narrow"><PageHead title="Start an ATP cycle" sub="Set the basics now. It starts as a draft, so you and the rest of exec can change the questions, case study and scoring before anyone applies." />
    <Section title="Basics"><div className="form-grid">
      <Field label="Name" id="nc-n" required className="span-2"><input id="nc-n" className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Winter 2027" maxLength={80} /></Field>
      <Field label="Opens" id="nc-o" required><DateTime id="nc-o" value={opens} onChange={setOpens} tz={tz} /></Field>
      <Field label="Closes" id="nc-c" required error={closes <= opens ? 'Pick a time after it opens.' : undefined}><DateTime id="nc-c" value={closes} onChange={setCloses} tz={tz} /></Field>
      <Field label="Class size" id="nc-s" required><input id="nc-s" className="input" type="number" min={1} max={200} value={size} onChange={e => setSize(Math.max(1, +e.target.value || 1))} /></Field></div>
      <div className="field"><span className="label">Leads</span><div className="atp-people">{db.members.filter(m => m.role === 'exec' && m.active !== false).map(m => { const on = leads.includes(m.id); return <label key={m.id} className={`check ${on ? 'on' : ''}`}><input type="checkbox" checked={on} disabled={m.id === me.id} onChange={() => setLeads(on ? leads.filter(x => x !== m.id) : [...leads, m.id])} />{m.name}</label>; })}</div><span className="field-hint">Leads all have the same access: release lists, make cuts, send decisions, change setup.</span></div>
      <div className="row-end">{onCancel && <Button onClick={onCancel}>Cancel</Button>}<Button variant="primary" disabled={!ok || busy} onClick={save}>Create draft</Button></div></Section></div>;
}

const SECTIONS: { id: SetupSection | 'data'; label: string }[] = [{ id: 'dates', label: 'Dates and size' }, { id: 'application', label: 'Application form' }, { id: 'scoring', label: 'Scoring' }, { id: 'people', label: 'People' }, { id: 'data', label: 'Import and data' }];
const KEYS = ['name', 'opensAt', 'closesAt', 'targetSize', 'reviewerIds', 'leadIds', 'questions', 'resume', 'rubric', 'roundWeights', 'bookingUrl'] as const;
// Postgres returns object keys in its own order, so compare with keys sorted.
const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== '').sort(([x], [y]) => x < y ? -1 : 1).map(([k, x]) => [k, canon(x)])) : v ?? null;
const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const newKey = (p: string) => p + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
const swapAt = <T,>(xs: T[], i: number, j: number) => { const a = xs.slice(); [a[i], a[j]] = [a[j], a[i]]; return a; };

export function SetupTab() {
  const { api, snap, cycle, run, busy, refresh, lead, setTab } = useAtp(); const { tz, db, toast } = useApp();
  const [f, setF] = React.useState<Cycle>(cycle), [del, setDel] = React.useState(false), [pub, setPub] = React.useState(false), [preview, setPreview] = React.useState(false), [sec, setSec] = React.useState<SetupSection | 'data'>('dates');
  const base = React.useRef(cycle);
  // When another lead saves, take their changes for everything I haven't touched and keep my own edits.
  React.useEffect(() => { const old = base.current; if (old === cycle) return; base.current = cycle; setF(x => ({ ...cycle, ...Object.fromEntries(KEYS.filter(k => !same(x[k], old[k])).map(k => [k, x[k]])) })); }, [cycle]);
  const set = (p: Partial<Cycle>) => setF(x => ({ ...x, ...p }));
  const changed = KEYS.filter(k => !same(f[k], cycle[k]));
  const started = snap.assignments.length > 0, scored = (r: Round) => snap.assignments.some(a => a.round === r && a.submittedAt), applied = snap.applicants.some(a => a.source === 'form');
  const badLink = !!f.bookingUrl && !/^https:\/\/\S+$/.test(f.bookingUrl), badDates = f.closesAt <= f.opensAt;
  const problem = badDates ? 'The close time is before the open time.' : badLink ? 'The booking link needs to start with https://.' : !f.name.trim() ? 'Give the cycle a name.' : f.questions.some(q => q.link && !/^https:\/\/\S+$/.test(q.link)) ? 'A materials link needs to start with https://.' : ROUNDS.some(r => !f.rubric[r].length || f.rubric[r].some(c => !c.label.trim())) ? 'Every scoring category needs a name.' : '';
  const save = () => run(() => api.updateCycle(cycle.id, Object.fromEntries(changed.map(k => [k, f[k] === '' ? undefined : f[k]])) as CycleInput, cycle.rev), 'Setup saved.');
  const execs = db.members.filter(m => m.role === 'exec' && (m.active !== false || f.reviewerIds.includes(m.id) || f.leadIds.includes(m.id)));
  const draft = !cycle.published && !snap.applicants.length;
  const exportCsv = () => {
    const cell = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };
    const by = ROUNDS.map(r => new Map(rankRound(snap, r).map(x => [x.applicant.id, x])));
    const rows = [['Name', 'Email', 'Major', 'Class year', 'Reached', 'Outcome', ...ROUNDS.map(r => ROUND_LABEL[r] + ' score')], ...snap.applicants.map(a => [a.name, a.email, a.major, a.classYear, ROUND_LABEL[a.round], a.outcome, ...by.map(m => m.get(a.id)?.roundScore?.toFixed(2) ?? '')])];
    const u = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })), l = document.createElement('a'); l.href = u; l.download = `ATP ${cycle.name}.csv`.replace(/[^\w .-]/g, ''); l.click(); setTimeout(() => URL.revokeObjectURL(u), 1000);
  };
  return <>
    {draft && <DraftBar unsaved={changed.length > 0} onPublish={() => setPub(true)} />}
    <div className="toolbar"><div className="views" role="group" aria-label="Setup section">{SECTIONS.filter(x => lead || x.id !== 'data').map(x => { const n = snap.comments.filter(c => c.section === x.id && !c.resolved).length; return <button key={x.id} className={`view ${sec === x.id ? 'on' : ''}`} aria-pressed={sec === x.id} onClick={() => setSec(x.id)}>{x.label}{n > 0 && <span>{n}</span>}</button>; })}</div>
      <Button size="sm" icon="eye" onClick={() => setPreview(true)}>Preview form</Button></div>
    <div className={`atp-setup ${sec === 'data' ? 'wide' : ''}`}>
      <fieldset className="atp-plain" disabled={!lead}>
        {sec === 'dates' && <Section title={<>Dates and size {cycleOpen(cycle) ? <Badge tone="green">Open now</Badge> : cycle.published ? <Badge tone="neutral">{Date.now() < +new Date(cycle.opensAt) ? 'Opens soon' : 'Closed'}</Badge> : <Badge tone="amber">Draft</Badge>}</>} id="su-form">
          {cycle.published && <div className="atp-link"><Icon name="link" /><span className="selectable">{applyLink(api.demo)}</span><Button size="sm" onClick={() => navigator.clipboard.writeText(applyLink(api.demo)).then(() => toast({ text: 'Link copied.' }), () => {})}>Copy</Button>
            {cycle.round === 'application' && !started && <Button size="sm" disabled={busy} onClick={() => run(() => api.updateCycle(cycle.id, { published: false }), 'The form is hidden.')}>Unpublish</Button>}</div>}
          <div className="form-grid">
            <Field label="Applications open" id="su-o" required><DateTime id="su-o" value={f.opensAt} onChange={v => set({ opensAt: v })} tz={tz} disabled={started} /></Field>
            <Field label="Applications close" id="su-c" required error={badDates ? 'Pick a time after it opens.' : undefined}><DateTime id="su-c" value={f.closesAt} onChange={v => set({ closesAt: v })} tz={tz} disabled={started} /></Field>
            <Field label="Cycle name" id="su-n" required><input id="su-n" className="input" value={f.name} maxLength={80} onChange={e => set({ name: e.target.value })} /></Field>
            <Field label="Class size" id="su-s" required><input id="su-s" className="input" type="number" min={1} max={200} value={f.targetSize} onChange={e => set({ targetSize: Math.max(1, +e.target.value || 1) })} /></Field>
            <Field label="Interview booking link" id="su-b" className="span-2" error={badLink ? 'Use a full https:// link.' : undefined} hint="Goes in interview invitations. A Microsoft Bookings or Calendly page works."><input id="su-b" className="input" value={f.bookingUrl ?? ''} onChange={e => set({ bookingUrl: e.target.value.trim() })} placeholder="https://" /></Field></div>
          <p className="muted small">{started ? 'Dates are locked because reading lists have been made. Until they\'re released, you can clear them in Overview to change the dates.' : 'You can move either date, even while the form is open, until you plan the reading lists. Moving the close date later reopens the form.'}</p>
        </Section>}
        {sec === 'application' && <FormEditor f={f} locked={applied} onChange={set} />}
        {sec === 'scoring' && <RubricEditor f={f} set={set} scored={scored} weightsLocked={cycle.round !== 'application'} />}
        {sec === 'people' && <>
          <Section title="Leads" aside={<span className="muted small">{f.leadIds.length} chosen</span>} id="su-l">
            <div className="atp-people">{execs.map(m => { const on = f.leadIds.includes(m.id); return <label key={m.id} className={`check ${on ? 'on' : ''}`}><input type="checkbox" checked={on} disabled={on && f.leadIds.length === 1} onChange={() => set({ leadIds: on ? f.leadIds.filter(x => x !== m.id) : [...f.leadIds, m.id] })} />{m.name}</label>; })}</div>
            <p className="muted small">Leads release lists, make cuts, send decisions and edit this setup. Every lead has the same access.</p></Section>
          <Section title="Application readers" aside={<span className="muted small">{f.reviewerIds.length} chosen</span>} id="su-r">
            <div className="atp-people">{execs.map(m => { const on = f.reviewerIds.includes(m.id); return <label key={m.id} className={`check ${on ? 'on' : ''}`}><input type="checkbox" checked={on} onChange={() => set({ reviewerIds: on ? f.reviewerIds.filter(x => x !== m.id) : [...f.reviewerIds, m.id] })} />{m.name}</label>; })}</div>
            <p className="muted small">These exec get reading lists. Any exec can interview, so there's nothing to choose for that. Add exec in Administration.{started && ' Changes here affect new assignments only.'}</p></Section></>}
        {sec === 'data' && <>{cycle.round === 'application' && !started ? <ImportBox /> : null}
          <Section title="Data" id="su-d"><div className="row-gap wrap">{!api.demo && <Button icon="upload" onClick={exportCsv} disabled={!snap.applicants.length}>Export scores</Button>}<Button variant="danger" icon="trash" onClick={() => setDel(true)}>Delete this cycle</Button></div>
            <p className="muted small">Applicants are told we delete their applications within a year. Export scores first if you want a record.</p></Section></>}
      </fieldset>
      {sec !== 'data' && <Comments key={sec} section={sec} />}
    </div>
    {changed.length > 0 && <div className="atp-savebar" role="region" aria-label="Unsaved changes"><span>{problem || 'You have unsaved changes'}</span><Button onClick={() => setF(cycle)}>Discard</Button><Button variant="primary" disabled={busy || !!problem} onClick={save}>Save setup</Button></div>}
    {preview && <Preview f={f} onClose={() => setPreview(false)} />}
    {pub && <Publish onClose={() => setPub(false)} onPublish={async () => { if (await run(() => api.updateCycle(cycle.id, { published: true }), 'Published. Share the link when you\'re ready.')) setTab('overview'); }} />}
    {del && <DeleteCycle onClose={() => setDel(false)} onDelete={async () => { setDel(false); await run(() => api.deleteCycle(cycle.id), 'Cycle deleted.'); refresh().catch(() => {}); }} />}
  </>;
}

function useSignoffs() {
  const { snap, cycle } = useAtp(); const { db } = useApp();
  const execs = db.members.filter(m => m.role === 'exec' && m.active !== false);
  return { execs, ok: new Set(snap.approvals.filter(a => a.rev === cycle.rev).map(a => a.memberId)), stale: new Set(snap.approvals.filter(a => a.rev !== cycle.rev).map(a => a.memberId)), open: snap.comments.filter(c => !c.resolved).length };
}
/** Everyone's agreement on the current version, and the way out of draft. */
function DraftBar({ unsaved, onPublish }: { unsaved: boolean; onPublish: () => void }) {
  const { api, cycle, run, busy, lead } = useAtp(); const { me, toast } = useApp(); const { execs, ok, stale } = useSignoffs();
  const mine = ok.has(me.id), count = execs.filter(m => ok.has(m.id)).length;
  const invite = `We're setting up ${cycle.name} ATP applications. Look over the questions and scoring, leave comments, and sign off when you're happy with it: ${api.demo ? 'https://uwig-recruiting.vercel.app' : location.origin}/#applicants`;
  return <section className="atp-next"><div><h2>{count === execs.length ? 'Everyone has signed off' : `${count} of ${execs.length} exec have signed off`}</h2>
    <div className="atp-next-body">{lead ? 'This is a draft. Change anything, and get the rest of exec to comment before you publish. Saving a change resets sign-offs.' : 'This is a draft. Leave comments on anything you\'d change, then sign off when you\'re happy with it.'}</div>
    <ul className="atp-signs">{execs.map(m => <li key={m.id} className={ok.has(m.id) ? 'ok' : ''} title={ok.has(m.id) ? 'Signed off' : stale.has(m.id) ? 'Signed off on an earlier version' : 'Hasn\'t signed off'}><Icon name={ok.has(m.id) ? 'check' : stale.has(m.id) ? 'undo' : 'clock'} size={12} />{m.name.split(' ')[0]}<span className="sr-only">{ok.has(m.id) ? ' signed off' : ' has not signed off'}</span></li>)}</ul></div>
    <span className="row-gap wrap"><Button size="md" onClick={() => navigator.clipboard.writeText(invite).then(() => toast({ text: 'Invite copied. Paste it in Teams.' }), () => {})}>Invite exec</Button>
      <Button variant={lead ? 'secondary' : 'primary'} icon={mine ? 'check' : undefined} disabled={busy || unsaved} title={unsaved ? 'Save your changes first' : undefined} onClick={() => run(() => api.approve(cycle.id, me.id, mine ? null : cycle.rev), mine ? 'Sign-off removed.' : 'Signed off.')}>{mine ? 'Signed off' : 'Sign off'}</Button>
      {lead && <Button variant="primary" disabled={busy || unsaved} title={unsaved ? 'Save your changes first' : undefined} onClick={onPublish}>Publish</Button>}</span></section>;
}
function Publish({ onClose, onPublish }: { onClose: () => void; onPublish: () => void }) {
  const { cycle } = useAtp(); const { tz } = useApp(); const { execs, ok, open } = useSignoffs(); const waiting = execs.filter(m => !ok.has(m.id));
  return <Confirm title="Publish the application?" confirmLabel="Publish" onClose={onClose} onConfirm={onPublish} body={<>
    <p>Anyone with the link and a UW account can apply from <strong>{fmtDateTime(cycle.opensAt, tz)}</strong> to <strong>{fmtDateTime(cycle.closesAt, tz)}</strong>.</p>
    {(waiting.length > 0 || open > 0) && <p>{waiting.length > 0 && `${waiting.map(m => m.name.split(' ')[0]).join(', ')} ${waiting.length === 1 ? 'hasn\'t' : 'haven\'t'} signed off. `}{open > 0 && `${plural(open, 'comment is', 'comments are')} still open.`} You can publish anyway.</p>}
    <p>Questions lock when the first person applies. Scoring for each round locks when the first score is submitted.</p></>} />;
}
function Comments({ section }: { section: SetupSection }) {
  const { api, snap, cycle, run, busy, lead } = useAtp(); const { me, tz } = useApp(); const name = useNames();
  const [text, setText] = React.useState(''), [old, setOld] = React.useState(false), all = snap.comments.filter(c => c.section === section), done = all.filter(c => c.resolved);
  return <aside className="atp-comments" aria-label="Comments"><h2>Comments</h2>
    {!all.length && <p className="muted small">Nothing yet. Any exec can comment here.</p>}
    <ul>{all.filter(c => old || !c.resolved).map(c => <li key={c.id} className={c.resolved ? 'done' : ''}><div className="row-between"><strong>{name(c.authorId)}</strong><small className="muted">{fmtDateTime(c.createdAt, tz)}</small></div><p>{c.body}</p>{(lead || c.authorId === me.id) && <button className="linkish small" disabled={busy} onClick={() => run(() => api.resolveComment(c.id, !c.resolved))}>{c.resolved ? 'Reopen' : 'Resolve'}</button>}</li>)}</ul>
    {done.length > 0 && <button className="linkish small" onClick={() => setOld(!old)}>{old ? 'Hide resolved' : `Show ${done.length} resolved`}</button>}
    <form onSubmit={async e => { e.preventDefault(); if (text.trim() && await run(() => api.comment(cycle.id, section, text.trim()))) setText(''); }}><textarea className="input" rows={2} maxLength={2000} aria-label="Add a comment" placeholder="Add a comment" value={text} onChange={e => setText(e.target.value)} /><Button type="submit" size="sm" disabled={busy || !text.trim()}>Comment</Button></form></aside>;
}
/** The real application page, filled from the unsaved draft. */
function Preview({ f, onClose }: { f: Cycle; onClose: () => void }) {
  const box = React.useRef<HTMLDivElement>(null);
  const api = React.useMemo<ApplyApi>(() => ({ demo: true, google: true, emailLink: false,
    async cycle() { return { id: 'preview', name: f.name, opensAt: f.opensAt, closesAt: f.closesAt, questions: f.questions, resume: f.resume, criteria: f.rubric.application.map(c => c.label), accepting: true, domain: 'uw.edu' }; },
    user(cb) { cb({ id: 'preview', email: 'applicant@uw.edu', name: '' }); return () => {}; }, async signIn() {}, async signInEmail() {}, async signOut() {}, async mine() { return null; }, async submit() { throw new Error('This is a preview, so nothing was sent.'); } }), [f]);
  React.useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }, was = document.body.style.overflow; document.body.style.overflow = 'hidden'; window.addEventListener('keydown', h); box.current?.focus(); return () => { document.body.style.overflow = was; window.removeEventListener('keydown', h); }; }, [onClose]);
  return <div className="atp-preview" role="dialog" aria-modal="true" aria-label="Application preview" tabIndex={-1} ref={box}><div className="atp-preview-bar"><strong>Preview</strong><span>This is what applicants see, including changes you haven't saved.</span><Button size="sm" onClick={onClose}>Close preview</Button></div><ApplyPage api={api} /></div>;
}
function DeleteCycle({ onClose, onDelete }: { onClose: () => void; onDelete: () => void }) {
  const { cycle, snap } = useAtp(); const [t, setT] = React.useState('');
  return <Confirm danger title={`Delete ${cycle.name}?`} confirmLabel="Delete everything" onClose={onClose} onConfirm={() => { if (t.trim() === cycle.name) onDelete(); }} body={<><p>This permanently deletes {plural(snap.applicants.length, 'application')}, every résumé, note, score and decision. It can't be undone.</p><label className="field"><span className="label">Type <strong>{cycle.name}</strong> to confirm. Nothing is deleted unless it matches.</span><input className="input" value={t} onChange={e => setT(e.target.value)} /></label></>} />;
}

const Move = ({ i, n, onMove, what }: { i: number; n: number; onMove: (j: number) => void; what: string }) => <span className="atp-move"><button type="button" className="icon-btn" disabled={i === 0} aria-label={`Move ${what} up`} onClick={() => onMove(i - 1)}><Icon name="up" size={15} /></button><button type="button" className="icon-btn" disabled={i === n - 1} aria-label={`Move ${what} down`} onClick={() => onMove(i + 1)}><Icon name="down" size={15} /></button></span>;
const Weight = ({ id, value, share, disabled, onChange, label }: { id: string; value: number; share: number; disabled?: boolean; onChange: (n: number) => void; label: string }) => <span className="atp-weight"><input id={id} className="input input-sm" type="number" min={1} max={100} disabled={disabled} value={value || ''} aria-label={label} onChange={e => onChange(Math.max(0, Math.min(100, Math.round(+e.target.value) || 0)))} onBlur={() => { if (!value) onChange(1); }} /><span className="atp-share"><i style={{ width: `${share}%` }} /></span><b>{share}%</b></span>;

function RubricEditor({ f, set, scored, weightsLocked }: { f: Cycle; set: (p: Partial<Cycle>) => void; scored: (r: Round) => boolean; weightsLocked: boolean }) {
  const [r, setR] = React.useState<Round>('application'), locked = scored(r), list = f.rubric[r], sum = list.reduce((t, c) => t + c.weight, 0) || 1, all = ROUNDS.reduce((t, x) => t + f.roundWeights[x], 0) || 1;
  const put = (l: typeof list) => set({ rubric: { ...f.rubric, [r]: l } }), edit = (i: number, p: Partial<Rubric[Round][0]>) => put(list.map((c, j) => j === i ? { ...c, ...p } : c));
  const remove = (key: string) => set({ rubric: { ...f.rubric, [r]: list.filter(c => c.key !== key) }, ...(r === 'application' && f.questions.some(q => q.criterion === key) ? { questions: f.questions.map(q => q.criterion === key ? { ...q, criterion: undefined } : q) } : {}) });
  return <><Section title="Scoring categories" id="su-u" aside={<div className="views" role="group" aria-label="Round">{ROUNDS.map(x => <button type="button" key={x} className={`view ${r === x ? 'on' : ''}`} aria-pressed={r === x} onClick={() => setR(x)}>{ROUND_LABEL[x]}</button>)}</div>}>
    <p className="muted small">{locked ? 'Locked because someone has submitted a score in this round.' : r === 'application' ? 'Rename, reweight, add or remove anything. Applicants see these names on the form, but not the weights or descriptions.' : 'Rename, reweight, add or remove anything. Applicants never see these.'}</p>
    <div className="atp-rubric">{list.map((c, i) => <div key={c.key} className="atp-cat"><div className="atp-cat-row"><Move i={i} n={list.length} what={c.label} onMove={j => !locked && put(swapAt(list, i, j))} />
      <input className="input" aria-label={`Category ${i + 1} name`} placeholder="Category name" disabled={locked} value={c.label} maxLength={80} onChange={e => edit(i, { label: e.target.value })} />
      <Weight id={`rb-w${i}`} label={`Weight of ${c.label}`} value={c.weight} share={Math.round((c.weight / sum) * 100)} disabled={locked} onChange={weight => edit(i, { weight })} />
      <button type="button" className="icon-btn" disabled={locked || list.length === 1} aria-label={`Remove ${c.label}`} title={list.length === 1 ? 'A round needs at least one category' : 'Remove'} onClick={() => remove(c.key)}><Icon name="trash" size={15} /></button></div>
      <details><summary>{r === 'application' ? 'What each score means' : 'Questions to ask and what each score means'}</summary>
        <div className="form-grid"><Field label="What to look for" id={`rb-h${i}`} className="span-2"><input id={`rb-h${i}`} className="input" disabled={locked} value={c.hint} onChange={e => edit(i, { hint: e.target.value })} /></Field>
          {r !== 'application' && <Field label="Questions to ask" id={`rb-p${i}`} className="span-2" hint="One per line. Interviewers see these beside the score."><textarea id={`rb-p${i}`} className="input" rows={3} disabled={locked} value={(c.prompts ?? []).join('\n')} onChange={e => edit(i, { prompts: e.target.value.split('\n') })} /></Field>}
          {[0, 1, 2, 3, 4].map(j => <div key={j} className="span-2 atp-anchor-edit"><label htmlFor={`rb-a${i}${j}`}>{j * 2 + 1}–{j * 2 + 2}</label><input id={`rb-a${i}${j}`} className="input" disabled={locked} value={c.anchors[j] ?? ''} placeholder="What this score looks like" onChange={e => edit(i, { anchors: [0, 1, 2, 3, 4].map(k => k === j ? e.target.value : c.anchors[k] ?? '') })} /></div>)}</div></details></div>)}</div>
    {!locked && <div><Button size="sm" icon="plus" onClick={() => put([...list, { key: newKey('c'), label: '', hint: '', weight: 1, anchors: ['', '', '', '', ''] }])}>Add category</Button></div>}
  </Section>
  <Section title="How much each round counts" id="su-w">
    <p className="muted small">{weightsLocked ? 'Locked after the first cut.' : 'Used for the overall score. After the technical round, only the application and technical weights apply.'}</p>
    <div className="atp-rubric">{ROUNDS.map(x => <div key={x} className="atp-round"><strong>{ROUND_LABEL[x]}</strong><Weight id={`rw-${x}`} label={`Weight of the ${ROUND_LABEL[x].toLowerCase()}`} value={f.roundWeights[x]} share={Math.round((f.roundWeights[x] / all) * 100)} disabled={weightsLocked} onChange={v => set({ roundWeights: { ...f.roundWeights, [x]: v } })} /></div>)}</div></Section></>;
}

function FormEditor({ f, locked, onChange }: { f: Cycle; locked: boolean; onChange: (p: Partial<Cycle>) => void }) {
  const qs = f.questions, put = (questions: Question[]) => onChange({ questions }), edit = (i: number, p: Partial<Question>) => put(qs.map((q, j) => j === i ? { ...q, ...p } : q));
  return <Section title="Application form" id="su-q">
    <p className="muted small">{locked ? 'Locked because people have already applied, so everyone answers the same form.' : 'Name, UW email, major, graduation year and LinkedIn are always asked. Everything below is up to you.'}</p>
    <div className="atp-round"><strong>Résumé</strong><Select ariaLabel="Résumé" className="input-sm" disabled={locked} value={f.resume} onChange={resume => onChange({ resume })} options={[{ value: 'required', label: 'Required' }, { value: 'optional', label: 'Optional' }, { value: 'off', label: 'Don\'t ask' }]} /></div>
    <ol className="atp-questions">{qs.map((q, i) => { const file = q.type === 'file'; return <li key={q.id}>
      <div className="atp-q-head"><Badge tone={file ? 'gold' : 'neutral'}>{file ? 'PDF upload' : 'Written answer'}</Badge><span className="spacer" /><Move i={i} n={qs.length} what={`question ${i + 1}`} onMove={j => !locked && put(swapAt(qs, i, j))} /><button type="button" className="icon-btn" disabled={locked} aria-label={`Remove question ${i + 1}`} onClick={() => put(qs.filter((_, j) => j !== i))}><Icon name="trash" size={15} /></button></div>
      <input className="input atp-q-title" aria-label={`Question ${i + 1}`} disabled={locked} value={q.label} maxLength={300} onChange={e => edit(i, { label: e.target.value })} placeholder={file ? 'Title, for example Case study' : 'Question'} />
      <textarea className="input" rows={file ? 6 : 2} aria-label={file ? `Instructions for ${q.label}` : `Help text for question ${i + 1}`} disabled={locked} value={q.help ?? ''} maxLength={file ? 6000 : 600} onChange={e => edit(i, { help: e.target.value })} placeholder={file ? 'Instructions: the prompt, what to include, page limit, how long it should take' : 'Help text (optional)'} />
      {file && <input className="input" type="url" aria-label="Link to materials" disabled={locked} value={q.link ?? ''} onChange={e => edit(i, { link: e.target.value.trim() })} placeholder="Link to materials, such as a case packet (optional, https://)" />}
      <div className="row-gap wrap">{!file && <label className="small">Word limit <input className="input input-sm w-80" type="number" min={10} max={600} disabled={locked} value={q.maxWords} onChange={e => edit(i, { maxWords: Math.max(1, Math.min(600, +e.target.value || 1)) })} /></label>}
        <label className="check"><input type="checkbox" checked={q.required} disabled={locked} onChange={e => edit(i, { required: e.target.checked })} />Required</label>
        <label className="small">Used to score <Select className="input-sm" disabled={locked} value={q.criterion ?? ''} placeholder="Anything" onChange={v => edit(i, { criterion: v || undefined })} options={f.rubric.application.map(c => ({ value: c.key, label: c.label || 'Unnamed category' }))} /></label></div></li>; })}</ol>
    {!locked && <div className="row-gap wrap"><Button size="sm" icon="plus" onClick={() => put([...qs, { id: newKey('q'), type: 'text', label: '', maxWords: 150, required: true }])}>Add written question</Button>
      <Button size="sm" icon="upload" onClick={() => put([...qs, { id: newKey('f'), type: 'file', label: qs.some(q => q.type === 'file') ? '' : 'Case study', help: '', maxWords: 0, required: true }])}>{qs.some(q => q.type === 'file') ? 'Add PDF upload' : 'Add case study (PDF)'}</Button></div>}
  </Section>;
}

const GUESS: [string, RegExp][] = [['email', /e-?mail/i], ['name', /^(full )?name|your name|first and last/i], ['major', /major/i], ['classYear', /grad|class year|year/i], ['linkedin', /linked/i], ['resumeUrl', /r[eé]sum[eé]|cv\b/i]];
/** Fallback for responses collected in Microsoft Forms: open the Excel export, save as CSV, choose it here. */
function ImportBox() {
  const { api, cycle, run, busy } = useAtp(); const { toast } = useApp();
  const [rows, setRows] = React.useState<string[][] | null>(null), [map, setMap] = React.useState<string[]>([]);
  const targets = [{ value: '', label: 'Skip' }, { value: 'name', label: 'Name' }, { value: 'email', label: 'Email' }, { value: 'major', label: 'Major' }, { value: 'classYear', label: 'Graduation year' }, { value: 'linkedin', label: 'LinkedIn' }, { value: 'resumeUrl', label: 'Résumé link' }, ...cycle.questions.map(q => ({ value: 'q:' + q.id, label: `Answer: ${q.label.slice(0, 40)}` })), { value: 'extra', label: 'Keep as an extra answer' }];
  const read = async (file?: File) => {
    if (!file) return; const t = parseCSV((await file.text()).replace(/^\ufeff/, '')).filter(r => r.some(c => c.trim()));
    if (t.length < 2) { toast({ text: 'That file has no rows. In Excel, choose Save As and pick CSV UTF-8.', tone: 'error' }); return; }
    const used = new Set<string>();
    setMap(t[0].map(h => { const q = cycle.questions.find(x => x.label.trim().toLowerCase() === h.trim().toLowerCase()); if (q) return 'q:' + q.id; const g = GUESS.find(([k, re]) => re.test(h.trim()) && !used.has(k)); if (g) { used.add(g[0]); return g[0]; } return /^(id|start time|completion time|last modified time)$/i.test(h.trim()) ? '' : 'extra'; })); setRows(t);
  };
  const go = async () => {
    const out: ImportRow[] = rows!.slice(1).map(r => { const o: ImportRow = { name: '', email: '', answers: {} }; map.forEach((m, i) => { const v = (r[i] ?? '').trim(); if (!m || !v) return; if (m === 'extra') o.answers[rows![0][i]] = v; else if (m.startsWith('q:')) o.answers[m.slice(2)] = v; else if (m === 'classYear') o.classYear = v.match(/20\d\d/)?.[0]; else if (m === 'resumeUrl') o.resumeUrl = v.split(/[;\s]/).find(x => x.startsWith('https://')); else (o as unknown as Record<string, string>)[m] = v; }); return o; });
    let n = 0; if (await run(async () => { n = await api.importRows(cycle.id, out); })) { toast({ text: `${plural(n, 'application')} imported.${n < out.length ? ` ${out.length - n} skipped (missing or repeated email).` : ''}` }); setRows(null); }
  };
  return <Section title="Import from a spreadsheet" id="su-i">
    {!rows ? <><p className="muted small">Already collected responses in Microsoft Forms? Save the Excel export as CSV UTF-8 and choose it here.</p><label className="btn btn-secondary btn-md atp-file"><Icon name="upload" />Choose CSV file<input type="file" accept=".csv,text/csv" onChange={e => { read(e.target.files?.[0]); e.target.value = ''; }} /></label></>
      : <><div className="table-wrap"><table className="table"><thead><tr><th>Column</th><th>First answer</th><th>Use as</th></tr></thead><tbody>{rows[0].map((h, i) => <tr key={i}><td>{h}</td><td className="muted">{(rows[1][i] ?? '').slice(0, 60)}</td><td><Select ariaLabel={`Use ${h} as`} className="input-sm" value={map[i]} onChange={v => setMap(map.map((x, j) => j === i ? v : x))} options={targets} /></td></tr>)}</tbody></table></div>
        <div className="row-end"><Button onClick={() => setRows(null)}>Cancel</Button><Button variant="primary" disabled={busy || !map.includes('name') || !map.includes('email')} onClick={go}>Import {plural(rows.length - 1, 'response')}</Button></div>{(!map.includes('name') || !map.includes('email')) && <Empty title="Choose which columns are the name and email" icon="alert" />}</>}
  </Section>;
}
