// The reading screen: application on the left, rubric on the right, next applicant on submit.
import React from 'react';
import { useApp } from '../app/store';
import { Badge, Button, Confirm, Empty, Icon, Progress } from '../ui/kit';
import { dateKey, fmtDateTime, timeKey, zonedToISO } from '../domain/time';
import { byline, useAtp } from './context';
import { BAND } from './defaults';
import { readTotal, readingOrder, scoresNeeded } from './scoring';
import { NoteFiles } from './files';
import type { Applicant, ApplicantDetail, Assignment, Criterion, Round, Scores } from './types';

export function useDetail(id?: string) {
  const { api } = useAtp();
  const cache = React.useRef(new Map<string, ApplicantDetail>());
  const [, bump] = React.useState(0); const [err, setErr] = React.useState('');
  React.useEffect(() => { setErr(''); if (id && !cache.current.has(id)) api.detail(id).then(d => { cache.current.set(id, d); bump(x => x + 1); }, e => setErr(e.message)); }, [id, api]);
  return { detail: id ? cache.current.get(id) : undefined, err };
}

export function ApplicationView({ a, detail, err, compact }: { a: Applicant; detail?: ApplicantDetail; err?: string; compact?: boolean }) {
  const { api, cycle } = useAtp();
  const [link, setLink] = React.useState<string | undefined>(); const [linkErr, setLinkErr] = React.useState('');
  const [show, setShow] = React.useState(!compact);
  React.useEffect(() => { let live = true; setLink(undefined); setLinkErr(''); if (detail && show) api.resumeLink(detail).then(u => { if (live) setLink(u); }, e => { if (live) setLinkErr(e.message); }); return () => { live = false; }; }, [detail, show, api]);
  if (err) return <Empty title="Couldn't load this application" icon="alert">{err}</Empty>;
  if (!detail) return <p className="muted" role="status">Loading application…</p>;
  const hosted = !!detail.resumePath;
  const extra = Object.keys(detail.answers).filter(k => detail.answers[k] && !cycle.questions.some(q => q.id === k));
  return <div className="atp-app">
    {cycle.questions.map(q => q.type === 'file' ? <PdfAnswer key={q.id} label={q.label} value={detail.answers[q.id]} compact={compact} /> : <section key={q.id}><h3>{q.label}</h3>{detail.answers[q.id] ? <p className="atp-answer">{detail.answers[q.id]}</p> : <p className="muted">No answer.</p>}</section>)}
    {extra.map(k => <section key={k}><h3>{k}</h3><p className="atp-answer">{detail.answers[k]}</p></section>)}
    {(cycle.resume !== 'off' || hosted || detail.resumeUrl) && <section>
      <div className="row-between"><h3>Résumé</h3><span className="row-gap">
        {detail.linkedin && <a href={detail.linkedin} target="_blank" rel="noopener noreferrer">LinkedIn</a>}
        {link && !api.demo && <a href={link} target="_blank" rel="noopener noreferrer">Open in new tab</a>}</span></div>
      {!show ? <Button size="sm" icon="file" onClick={() => setShow(true)}>Show résumé</Button>
        : api.demo ? <DemoResume a={a} detail={detail} /> : linkErr ? <p className="field-error">{linkErr}</p>
        : link && hosted ? <iframe className="atp-pdf" title={`${a.name}'s résumé`} src={link} /> : link ? null
        : <p className="muted">{hosted ? 'Loading résumé…' : 'No résumé attached.'}</p>}
    </section>}
  </div>;
}
/** A PDF someone uploaded for a question, such as a case study. */
function PdfAnswer({ label, value, compact }: { label: string; value?: string; compact?: boolean }) {
  const { api } = useAtp(); const [link, setLink] = React.useState<string | undefined>(), [show, setShow] = React.useState(!compact), [err, setErr] = React.useState('');
  const outside = value?.startsWith('https://');
  React.useEffect(() => { let on = true; if (value && !outside && !api.demo) api.applicantFile(value).then(u => { if (on) setLink(u); }, e => { if (on) setErr(e.message); }); return () => { on = false; }; }, [value, outside, api]);
  const href = outside ? value : link;
  return <section><div className="row-between"><h3>{label}</h3>{href && <a href={href} target="_blank" rel="noopener noreferrer">Open in new tab</a>}</div>
    {!value ? <p className="muted">Not submitted.</p> : err ? <p className="field-error">{err}</p> : api.demo ? <p className="atp-paper">Their PDF opens here. The demo has no real files.</p>
      : outside ? null : !show ? <Button size="sm" icon="file" onClick={() => setShow(true)}>Show PDF</Button> : link ? <iframe className="atp-pdf" title={label} src={link} /> : <p className="muted">Loading PDF…</p>}</section>;
}
/** The demo has no files, so it draws a sample page in place of a PDF. */
function DemoResume({ a, detail }: { a: Applicant; detail: ApplicantDetail }) {
  return <div className="atp-paper"><strong>{a.name}</strong><span>{a.email}</span><h4>Education</h4><p>University of Washington, {a.major}, expected June {a.classYear}</p><h4>Experience</h4><p>{detail.answers.experience?.replace(/\.$/, '').split('. ').slice(0, 2).join('. ')}.</p><h4>Skills</h4><p>Excel, Python, PowerPoint</p><em>Sample résumé for the demo</em></div>;
}

export function ScoreTab() {
  const { snap, cycle, lead, setTab } = useAtp(); const { me, tz } = useApp();
  const r = cycle.round, scoring = r !== 'done';
  const mine = React.useMemo(() => scoring ? readingOrder(me.id, snap.assignments.filter(a => a.reviewerId === me.id && a.round === r && !a.recused && snap.applicants.some(p => p.id === a.applicantId && p.outcome === 'active'))) : [], [snap, me.id, r, scoring]);
  const [cur, setCur] = React.useState<string | null>(null);
  const todo = mine.filter(a => !a.submittedAt), at = mine.find(a => a.id === cur) ?? todo[0] ?? null;
  if (!scoring) return <Empty title="Scoring is finished" icon="check">The class has been chosen. Scores are in Ranking.</Empty>;
  if (!cycle.released) return <Empty title={`Your ${r === 'application' ? 'reading' : 'interview'} list isn't out yet`} icon="clock" action={lead ? <Button onClick={() => setTab('overview')}>Go to overview</Button> : undefined}>{lead ? 'Plan the lists in Overview, then release them. Yours appears here with everyone else\'s.' : 'It appears here as soon as the lead releases it.'}</Empty>;
  if (!mine.length) return <Empty title={r === 'application' ? 'No reads assigned to you yet' : 'No interviews assigned to you yet'} icon="clock">The lead hasn't given you anyone this round.</Empty>;
  const app = (a: Assignment) => snap.applicants.find(p => p.id === a.applicantId)!;
  const when = (p: Applicant) => r === 'technical' ? p.technicalAt : r === 'behavioral' ? p.behavioralAt : undefined;
  return <div className="atp-read">
    <aside className="atp-queue" aria-label="Your applicants">
      <div className="atp-queue-head"><strong>{mine.length - todo.length} of {mine.length} scored</strong><Progress value={mine.length - todo.length} max={mine.length} label="Your progress" /></div>
      <ol>{mine.map(a => <li key={a.id}><button className={at?.id === a.id ? 'on' : ''} aria-current={at?.id === a.id || undefined} onClick={() => setCur(a.id)}>
        <span className={`atp-dot ${a.submittedAt ? 'done' : ''}`}>{a.submittedAt && <Icon name="check" size={11} />}</span><span><span>{app(a).name}</span><small>{when(app(a)) ? fmtDateTime(when(app(a)), tz) : a.practice ? 'Everyone reads this one' : byline(app(a))}</small></span></button></li>)}</ol>
    </aside>
    {at ? <Reader key={at.id} asg={at} a={app(at)} round={r as Round} onNext={() => { const i = mine.findIndex(x => x.id === at.id), rest = [...mine.slice(i + 1), ...mine.slice(0, i)].find(x => !x.submittedAt); setCur(rest?.id ?? null); window.scrollTo({ top: 0 }); }} />
      : <Empty title="You've scored everyone on your list" icon="check">Pick a name to look back at it. Results open when the lead closes the round.</Empty>}
  </div>;
}

/** Unsubmitted scores typed in this tab, so leaving an applicant and coming back shows the latest draft. */
const localDrafts = new Map<string, { scores: Scores; note: string }>();

export function Reader({ asg, a, round, onNext }: { asg: Assignment; a: Applicant; round: Round; onNext: () => void }) {
  const interview = round !== 'application';
  const { api, snap, cycle, run, busy } = useAtp(); const { toast, tz } = useApp();
  const { detail, err } = useDetail(a.id);
  const saved = localDrafts.get(asg.id) ?? snap.scores.find(s => s.assignmentId === asg.id);
  const [scores, setScores] = React.useState<Scores>(saved?.scores ?? {}), [note, setNote] = React.useState(saved?.note ?? '');
  const [recuse, setRecuse] = React.useState(false), [draft, setDraft] = React.useState<'none' | 'saved' | 'saving' | 'dirty' | 'failed'>(saved ? 'saved' : 'none');
  const peers = snap.assignments.filter(x => x.applicantId === a.id && x.round === round && !x.recused);
  const locked = !!asg.submittedAt && peers.every(x => x.submittedAt) && peers.length >= scoresNeeded(a, round);
  const criteria = cycle.rubric[round], total = readTotal(criteria, scores), done = criteria.every(c => scores[c.key] !== undefined);
  const live = React.useRef({ scores, note, dirty: false }); live.current.scores = scores; live.current.note = note;
  React.useEffect(() => { if (live.current.dirty) localDrafts.set(asg.id, { scores, note }); }, [scores, note, asg.id]);
  const queue = React.useRef<Promise<unknown>>(Promise.resolve());
  // Drafts save themselves a moment after the last change, and when moving to someone else.
  const flush = React.useCallback(() => {
    if (!live.current.dirty || asg.submittedAt) return; live.current.dirty = false; setDraft('saving');
    queue.current = queue.current.then(() => api.saveScore(asg.id, live.current.scores, live.current.note, false)).then(() => setDraft('saved'), () => { live.current.dirty = true; setDraft('failed'); });
  }, [api, asg.id, asg.submittedAt]);
  React.useEffect(() => { if (draft !== 'dirty') return; const t = setTimeout(flush, 900); return () => clearTimeout(t); }, [draft, scores, note, flush]);
  React.useEffect(() => flush, [flush]);
  const change = () => { live.current.dirty = true; setDraft('dirty'); };
  const set = (k: string, v: number) => { setScores(s => ({ ...s, [k]: v })); change(); };
  const submit = async () => {
    if (!done) { toast({ text: 'Score every category first.', tone: 'error' }); return; }
    live.current.dirty = false; await queue.current;
    if (await run(() => api.saveScore(asg.id, scores, note, true))) { localDrafts.delete(asg.id); onNext(); } else { live.current.dirty = true; setDraft('dirty'); }
  };
  const at = round === 'technical' ? a.technicalAt : round === 'behavioral' ? a.behavioralAt : undefined;
  return <>
    <article className="atp-sheet" aria-label={`${a.name}'s application`}>
      <header><div><h2>{a.name}</h2><p className="muted">{[a.major, a.classYear && `Class of ${a.classYear}`].filter(Boolean).join(', ')}</p></div>{asg.practice && <Badge tone="gold">Everyone reads this one</Badge>}</header>
      {round !== 'application' && <><InterviewTime a={a} round={round} at={at} tz={tz} />
        <section className="atp-prompts"><h3>Ask everyone these</h3>{!criteria.some(c => c.prompts?.some(p => p.trim())) && <p>No questions yet. Add them to the rubric in Setup before the first interview.</p>}{criteria.filter(c => c.prompts?.some(p => p.trim())).map(c => <div key={c.key}><strong>{c.label}</strong><ul>{c.prompts!.filter(p => p.trim()).map(p => <li key={p}>{p}</li>)}</ul></div>)}</section></>}
      <ApplicationView a={a} detail={detail} err={err} compact={round !== 'application'} />
    </article>
    <form className="atp-panel" onSubmit={e => { e.preventDefault(); submit(); }} aria-label="Scores">
      {criteria.map(c => <ScoreInput key={c.key} c={c} value={scores[c.key]} disabled={locked} onChange={v => set(c.key, v)} />)}
      <label className="atp-note"><span>{interview ? 'Interview notes' : 'Notes for the final discussion'}</span><textarea className="input" rows={interview ? 6 : 3} maxLength={4000} value={note} disabled={locked} onChange={e => { setNote(e.target.value); change(); }} /></label>
      {interview && <NoteFiles assignmentId={asg.id} edit />}
      <div className="atp-total"><span><strong>{total === undefined ? '–' : total.toFixed(1)}</strong> your score</span>
        {locked ? <Badge tone="neutral">Locked</Badge> : <Button type="submit" variant="primary" disabled={busy || !done}>{asg.submittedAt ? 'Update score' : interview ? 'Submit score' : 'Submit and next'}</Button>}</div>
      <div className="row-between small muted"><span role="status">{locked ? interview ? 'This applicant has all their scores.' : 'Everyone has scored this applicant.' : asg.submittedAt ? `Submitted. You can change it until your co-${interview ? 'interviewer' : 'reader'} finishes.` : draft === 'failed' ? 'Draft not saved. Check your connection.' : draft === 'none' ? 'Only you can see your scores for now.' : draft === 'saved' ? 'Draft saved' : 'Saving…'}</span>
        {!asg.submittedAt && <button type="button" className="linkish" onClick={() => setRecuse(true)}>{interview ? 'Remove from my list' : 'I know this person'}</button>}</div>
    </form>
    {recuse && interview && <Confirm danger title={`Remove ${a.name} from your list?`} confirmLabel="Remove" onClose={() => setRecuse(false)} onConfirm={async () => { live.current.dirty = false; localDrafts.delete(asg.id); await queue.current; if (await run(() => api.dropInterview(asg.id), 'Removed from your list.')) onNext(); }}
      body={<p>Use this if you picked the wrong person. Your draft score, notes and attachments for them will be deleted.</p>} />}
    {recuse && !interview && <Confirm title={`Step aside from ${a.name}?`} confirmLabel="Step aside" onClose={() => setRecuse(false)} onConfirm={async () => { live.current.dirty = false; localDrafts.delete(asg.id); if (await run(() => api.reassign(asg.id), 'Moved to another reader.')) onNext(); }}
      body={<p>Use this if you're friends, roommates, dating, related, or have worked closely together. Another reader will take over, and your draft will be deleted.</p>} />}
  </>;
}

function ScoreInput({ c, value, onChange, disabled }: { c: Criterion; value?: number; onChange: (v: number) => void; disabled?: boolean }) {
  const [hover, setHover] = React.useState<number | undefined>(); const shown = hover ?? value;
  return <fieldset className="atp-score" disabled={disabled}>
    <legend>{c.label}</legend><p className="muted small">{c.hint}</p>
    <div className="atp-scale" onMouseLeave={() => setHover(undefined)}>
      {Array.from({ length: 10 }, (_, i) => i + 1).map(n => <label key={n} className={`${value === n ? 'on' : ''} ${value !== undefined && n < value ? 'under' : ''}`} onMouseEnter={() => setHover(n)}>
        <input type="radio" name={`s-${c.key}`} value={n} checked={value === n} onChange={() => onChange(n)} />{n}</label>)}
    </div>
    <p className={`atp-anchor ${shown === undefined ? 'muted' : ''}`} aria-live="polite">{shown === undefined ? 'Pick a number to see what it means.' : <><strong>{BAND(shown) * 2 + 1}–{BAND(shown) * 2 + 2}</strong> {c.anchors[BAND(shown)] || 'No description written for this score.'}</>}</p>
    {c.anchors.some(Boolean) && <details><summary>Whole scale</summary><ol className="atp-anchors">{c.anchors.map((t, i) => <li key={i}><strong>{i * 2 + 1}–{i * 2 + 2}</strong><span>{t}</span></li>)}</ol></details>}
  </fieldset>;
}

function InterviewTime({ a, round, at, tz }: { a: Applicant; round: 'technical' | 'behavioral'; at?: string; tz: string }) {
  const { api, run } = useAtp();
  const [d, setD] = React.useState(at ? dateKey(at, tz) : ''), [t, setT] = React.useState(at ? timeKey(at, tz) : '');
  const next = d && t ? zonedToISO(d, t, tz) : null, changed = next !== null && next !== (at ? new Date(at).toISOString() : null);
  return <div className="atp-when"><Icon name="calendar" /><input className="input input-sm" type="date" aria-label="Interview date" value={d} onChange={e => setD(e.target.value)} /><input className="input input-sm" type="time" step={300} aria-label="Interview time" value={t} onChange={e => setT(e.target.value)} />
    {changed ? <Button size="sm" variant="primary" onClick={() => run(() => api.setInterview(a.id, round, next), 'Interview time saved.')}>Save time</Button> : at ? <Button size="sm" variant="ghost" onClick={() => { setD(''); setT(''); run(() => api.setInterview(a.id, round, null), 'Interview time cleared.'); }}>Clear</Button> : <span className="muted small">Set the interview time. Both interviewers see it.</span>}</div>;
}
