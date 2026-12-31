import React from 'react';
import { useApp } from '../app/store';
import { Badge, Button, Confirm, Empty, Field, Icon, PageHead, Section, Select } from '../ui/kit';
import { parseCSV } from '../domain/imports';
import { addDays, dateKey, timeKey, todayKey, zonedToISO } from '../domain/time';
import type { AtpApi, CycleInput, ImportRow } from './api';
import { plural, useAtp } from './context';
import { DEFAULT_QUESTIONS, DEFAULT_RUBRIC } from './defaults';
import { cycleOpen, rankRound } from './scoring';
import { ROUNDS, ROUND_LABEL } from './types';
import type { Cycle, Question, Round, Rubric } from './types';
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
    onDone(await api.createCycle({ name: name.trim(), opensAt: opens, closesAt: closes, targetSize: size, reviewerIds: db.members.filter(m => m.role === 'exec' && m.active !== false).map(m => m.id), questions: previous?.questions ?? DEFAULT_QUESTIONS, rubric: previous?.rubric ?? DEFAULT_RUBRIC, roundWeights: previous?.roundWeights ?? { application: 1, technical: 1, behavioral: 1 }, adjustReaders: false, leadIds: leads, bookingUrl: undefined, emails: previous?.emails ?? {} }));
  } catch (e) { toast({ text: e instanceof Error ? e.message : 'Could not create the cycle.', tone: 'error' }); setBusy(false); } };
  return <div className="page narrow"><PageHead title="Start an ATP cycle" sub="Set the basics now. You can check the questions, rubric and readers before publishing." />
    <Section title="Basics"><div className="form-grid">
      <Field label="Name" id="nc-n" required className="span-2"><input id="nc-n" className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Winter 2027" maxLength={80} /></Field>
      <Field label="Opens" id="nc-o" required><DateTime id="nc-o" value={opens} onChange={setOpens} tz={tz} /></Field>
      <Field label="Closes" id="nc-c" required error={closes <= opens ? 'Pick a time after it opens.' : undefined}><DateTime id="nc-c" value={closes} onChange={setCloses} tz={tz} /></Field>
      <Field label="Class size" id="nc-s" required><input id="nc-s" className="input" type="number" min={1} max={200} value={size} onChange={e => setSize(Math.max(1, +e.target.value || 1))} /></Field></div>
      <div className="field"><span className="label">Leads</span><div className="atp-people">{db.members.filter(m => m.role === 'exec' && m.active !== false).map(m => { const on = leads.includes(m.id); return <label key={m.id} className={`check ${on ? 'on' : ''}`}><input type="checkbox" checked={on} disabled={m.id === me.id} onChange={() => setLeads(on ? leads.filter(x => x !== m.id) : [...leads, m.id])} />{m.name}</label>; })}</div><span className="field-hint">Leads all have the same access: release lists, make cuts, send decisions, change setup.</span></div>
      <div className="row-end">{onCancel && <Button onClick={onCancel}>Cancel</Button>}<Button variant="primary" disabled={!ok || busy} onClick={save}>Create cycle</Button></div></Section></div>;
}

export function SetupTab() {
  const { api, snap, cycle, run, busy, refresh } = useAtp(); const { tz, db, toast } = useApp();
  const [f, setF] = React.useState<Cycle>(cycle), [del, setDel] = React.useState(false), [pub, setPub] = React.useState(false);
  const set = (p: Partial<Cycle>) => setF(x => ({ ...x, ...p }));
  const KEYS = ['name', 'opensAt', 'closesAt', 'targetSize', 'reviewerIds', 'leadIds', 'questions', 'rubric', 'roundWeights', 'bookingUrl'] as const;
  const changed = KEYS.filter(k => JSON.stringify(f[k] ?? null) !== JSON.stringify(cycle[k] ?? null));
  const started = snap.assignments.length > 0, scored = (r: Round) => snap.assignments.some(a => a.round === r && a.submittedAt), applied = snap.applicants.some(a => a.source === 'form');
  const badLink = !!f.bookingUrl && !/^https:\/\/\S+$/.test(f.bookingUrl), badDates = f.closesAt <= f.opensAt;
  const save = () => run(() => api.updateCycle(cycle.id, Object.fromEntries(changed.map(k => [k, f[k] === '' ? undefined : f[k]])) as CycleInput), 'Setup saved.');
  const execs = db.members.filter(m => m.role === 'exec' && (m.active !== false || f.reviewerIds.includes(m.id) || f.leadIds.includes(m.id)));
  const exportCsv = () => {
    const cell = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`; };
    const by = ROUNDS.map(r => new Map(rankRound(snap, r).map(x => [x.applicant.id, x])));
    const rows = [['Name', 'Email', 'Major', 'Class year', 'Reached', 'Outcome', ...ROUNDS.map(r => ROUND_LABEL[r] + ' score')], ...snap.applicants.map(a => [a.name, a.email, a.major, a.classYear, ROUND_LABEL[a.round], a.outcome, ...by.map(m => m.get(a.id)?.roundScore?.toFixed(2) ?? '')])];
    const u = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })), l = document.createElement('a'); l.href = u; l.download = `ATP ${cycle.name}.csv`.replace(/[^\w .-]/g, ''); l.click(); setTimeout(() => URL.revokeObjectURL(u), 1000);
  };
  return <>
    <Section title={<>Application form {cycleOpen(cycle) ? <Badge tone="green">Open</Badge> : cycle.published ? <Badge tone="neutral">{Date.now() < +new Date(cycle.opensAt) ? 'Opens soon' : 'Closed'}</Badge> : <Badge tone="amber">Not published</Badge>}</>} id="su-form">
      <div className="atp-link"><Icon name="link" /><span className="selectable">{applyLink(api.demo)}</span><Button size="sm" onClick={() => navigator.clipboard.writeText(applyLink(api.demo)).then(() => toast({ text: 'Link copied.' }), () => {})}>Copy</Button>
        {!cycle.published ? <Button size="sm" variant="primary" disabled={busy || changed.length > 0} title={changed.length ? 'Save your changes first' : undefined} onClick={() => setPub(true)}>Publish</Button> : cycle.round === 'application' && !started && <Button size="sm" disabled={busy} onClick={() => run(() => api.updateCycle(cycle.id, { published: false }), 'The form is hidden.')}>Unpublish</Button>}</div>
      <div className="form-grid">
        <Field label="Cycle name" id="su-n" required><input id="su-n" className="input" value={f.name} maxLength={80} onChange={e => set({ name: e.target.value })} /></Field>
        <Field label="Class size" id="su-s" required><input id="su-s" className="input" type="number" min={1} max={200} value={f.targetSize} onChange={e => set({ targetSize: Math.max(1, +e.target.value || 1) })} /></Field>
        <Field label="Opens" id="su-o" required><DateTime id="su-o" value={f.opensAt} onChange={v => set({ opensAt: v })} tz={tz} disabled={started} /></Field>
        <Field label="Closes" id="su-c" required error={badDates ? 'Pick a time after it opens.' : undefined}><DateTime id="su-c" value={f.closesAt} onChange={v => set({ closesAt: v })} tz={tz} disabled={started} /></Field>
        <Field label="Interview booking link" id="su-b" className="span-2" error={badLink ? 'Use a full https:// link.' : undefined} hint="Goes in interview invitations. A Microsoft Bookings or Calendly page works."><input id="su-b" className="input" value={f.bookingUrl ?? ''} onChange={e => set({ bookingUrl: e.target.value.trim() })} placeholder="https://" /></Field></div>
    </Section>
    <Section title="Application readers" aside={<span className="muted small">{f.reviewerIds.length} chosen</span>} id="su-r">
      <div className="atp-people">{execs.map(m => { const on = f.reviewerIds.includes(m.id); return <label key={m.id} className={`check ${on ? 'on' : ''}`}><input type="checkbox" checked={on} onChange={() => set({ reviewerIds: on ? f.reviewerIds.filter(x => x !== m.id) : [...f.reviewerIds, m.id] })} />{m.name}</label>; })}</div>
      <p className="muted small">These exec get reading lists. Any exec can interview, so there's nothing to choose for that. Add exec in Administration.{started && ' Changes here affect new assignments only.'}</p></Section>
    <Section title="Leads" aside={<span className="muted small">{f.leadIds.length} chosen</span>} id="su-l">
      <div className="atp-people">{execs.map(m => { const on = f.leadIds.includes(m.id); return <label key={m.id} className={`check ${on ? 'on' : ''}`}><input type="checkbox" checked={on} disabled={on && f.leadIds.length === 1} onChange={() => set({ leadIds: on ? f.leadIds.filter(x => x !== m.id) : [...f.leadIds, m.id] })} />{m.name}</label>; })}</div>
      <p className="muted small">Leads release lists, make cuts, send decisions and change this page. Everyone else only reads and scores. Every lead has the same access, so any of them can cover.</p></Section>
    <RubricEditor f={f} set={set} scored={scored} weightsLocked={cycle.round !== 'application'} />
    <QuestionEditor qs={f.questions} rubric={f.rubric} locked={applied} onChange={questions => set({ questions })} />
    {cycle.round === 'application' && !started && <ImportBox />}
    <Section title="Data" id="su-d"><div className="row-gap wrap">{!api.demo && <Button icon="upload" onClick={exportCsv} disabled={!snap.applicants.length}>Export scores</Button>}<Button variant="danger" icon="trash" onClick={() => setDel(true)}>Delete this cycle</Button></div>
      <p className="muted small">Applicants are told we delete their applications within a year. Export scores first if you want a record.</p></Section>
    {changed.length > 0 && <div className="atp-savebar" role="region" aria-label="Unsaved changes"><span>You have unsaved changes</span><Button onClick={() => setF(cycle)}>Discard</Button><Button variant="primary" disabled={busy || badLink || badDates || !f.name.trim()} onClick={save}>Save setup</Button></div>}
    {pub && <Confirm title="Publish the application?" confirmLabel="Publish" onClose={() => setPub(false)} onConfirm={() => run(() => api.updateCycle(cycle.id, { published: true }), 'Published. Share the link when you\'re ready.')} body={<p>Anyone with the link and a UW account can apply between the open and close times. Questions lock when the first person applies.</p>} />}
    {del && <DeleteCycle onClose={() => setDel(false)} onDelete={async () => { setDel(false); await run(() => api.deleteCycle(cycle.id), 'Cycle deleted.'); refresh().catch(() => {}); }} />}
  </>;
}
function DeleteCycle({ onClose, onDelete }: { onClose: () => void; onDelete: () => void }) {
  const { cycle, snap } = useAtp(); const [t, setT] = React.useState('');
  return <Confirm danger title={`Delete ${cycle.name}?`} confirmLabel="Delete everything" onClose={onClose} onConfirm={() => { if (t.trim() === cycle.name) onDelete(); }} body={<><p>This permanently deletes {plural(snap.applicants.length, 'application')}, every résumé, note, score and decision. It can't be undone.</p><label className="field"><span className="label">Type <strong>{cycle.name}</strong> to confirm. Nothing is deleted unless it matches.</span><input className="input" value={t} onChange={e => setT(e.target.value)} /></label></>} />;
}

function RubricEditor({ f, set, scored, weightsLocked }: { f: Cycle; set: (p: Partial<Cycle>) => void; scored: (r: Round) => boolean; weightsLocked: boolean }) {
  const [r, setR] = React.useState<Round>('application'), locked = scored(r), list = f.rubric[r], sum = list.reduce((t, c) => t + c.weight, 0) || 1, all = ROUNDS.reduce((t, x) => t + f.roundWeights[x], 0) || 1;
  const edit = (i: number, p: Partial<Rubric[Round][0]>) => set({ rubric: { ...f.rubric, [r]: list.map((c, j) => j === i ? { ...c, ...p } : c) } });
  return <Section title="Rubric" id="su-u" aside={<div className="views" role="group" aria-label="Rubric round">{ROUNDS.map(x => <button key={x} className={`view ${r === x ? 'on' : ''}`} aria-pressed={r === x} onClick={() => setR(x)}>{ROUND_LABEL[x]}</button>)}</div>}>
    {locked && <p className="muted small">Locked because scoring has started.</p>}
    <div className="atp-rubric">{list.map((c, i) => <details key={c.key}><summary><strong>{c.label}</strong><span className="muted">{Math.round((c.weight / sum) * 100)}% of this round</span></summary>
      <div className="form-grid"><Field label="Category" id={`rb-l${i}`} required><input id={`rb-l${i}`} className="input" disabled={locked} value={c.label} onChange={e => edit(i, { label: e.target.value })} /></Field>
        <Field label="Weight" id={`rb-w${i}`} required><Select id={`rb-w${i}`} disabled={locked} value={String(c.weight)} onChange={v => edit(i, { weight: +v })} options={['1', '2', '3', '4', '5']} /></Field>
        <Field label="What to look for" id={`rb-h${i}`} required className="span-2"><input id={`rb-h${i}`} className="input" disabled={locked} value={c.hint} onChange={e => edit(i, { hint: e.target.value })} /></Field>
        {r !== 'application' && <Field label="Questions to ask" id={`rb-p${i}`} className="span-2" hint="One per line. Interviewers see these beside the score."><textarea id={`rb-p${i}`} className="input" rows={3} disabled={locked} value={(c.prompts ?? []).join('\n')} onChange={e => edit(i, { prompts: e.target.value.split('\n') })} /></Field>}
        {c.anchors.map((t, j) => <Field key={j} label={`${j * 2 + 1}–${j * 2 + 2}`} id={`rb-a${i}${j}`} required className="span-2 atp-anchor-edit"><input id={`rb-a${i}${j}`} className="input" disabled={locked} value={t} onChange={e => edit(i, { anchors: c.anchors.map((x, k) => k === j ? e.target.value : x) })} /></Field>)}</div></details>)}</div>
    <div className="atp-weights"><strong>How rounds combine</strong>{ROUNDS.map(x => <label key={x}>{ROUND_LABEL[x]}<Select disabled={weightsLocked} className="input-sm" value={String(f.roundWeights[x])} onChange={v => set({ roundWeights: { ...f.roundWeights, [x]: +v } })} options={['1', '2', '3', '4']} /><span className="muted">{Math.round((f.roundWeights[x] / all) * 100)}%</span></label>)}</div>
  </Section>;
}

function QuestionEditor({ qs, rubric, locked, onChange }: { qs: Question[]; rubric: Rubric; locked: boolean; onChange: (q: Question[]) => void }) {
  const edit = (i: number, p: Partial<Question>) => onChange(qs.map((q, j) => j === i ? { ...q, ...p } : q));
  return <Section title="Application questions" aside={!locked && <Button size="sm" icon="plus" onClick={() => onChange([...qs, { id: 'q' + Date.now().toString(36), label: '', maxWords: 150, required: true }])}>Add question</Button>} id="su-q">
    <p className="muted small">{locked ? 'Locked because people have applied.' : 'Name, major, class year, résumé and LinkedIn are always asked.'}</p>
    <ol className="atp-questions">{qs.map((q, i) => <li key={q.id}>
      <input className="input" aria-label={`Question ${i + 1}`} disabled={locked} value={q.label} onChange={e => edit(i, { label: e.target.value })} placeholder="Question" />
      <input className="input" aria-label={`Help text for question ${i + 1}`} disabled={locked} value={q.help ?? ''} onChange={e => edit(i, { help: e.target.value })} placeholder="Help text (optional)" />
      <div className="row-gap wrap"><label className="small">Word limit <input className="input input-sm w-80" type="number" min={10} max={600} disabled={locked} value={q.maxWords} onChange={e => edit(i, { maxWords: Math.max(10, Math.min(600, +e.target.value || 10)) })} /></label>
        <label className="check"><input type="checkbox" checked={q.required} disabled={locked} onChange={e => edit(i, { required: e.target.checked })} />Required</label>
        {q.criterion && <span className="muted small">Helps score {rubric.application.find(c => c.key === q.criterion)?.label.toLowerCase()}</span>}
        {!locked && qs.length > 1 && <button className="icon-btn" aria-label={`Remove question ${i + 1}`} onClick={() => onChange(qs.filter((_, j) => j !== i))}><Icon name="trash" size={14} /></button>}</div></li>)}</ol></Section>;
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
