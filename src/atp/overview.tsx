import React from 'react';
import { useApp } from '../app/store';
import { Badge, Button, Icon, Progress, Section } from '../ui/kit';
import { fmtDateTime } from '../domain/time';
import { useAtp, useNames, plural } from './context';
import { cycleOpen, planReads, rankRound, readerStats } from './scoring';
import { DEFAULT_KEEP } from './defaults';
import { ROUNDS } from './types';
import type { Round } from './types';
import { pendingBatches } from './emails';
import { coverage, interviewTime } from './interview';

export const applyLink = (demo?: boolean) => demo ? 'https://uwig-recruiting.vercel.app/apply' : `${location.origin}/apply`;

/** Title, the five stages and the tabs. The stage bar is the one place that says where the cycle is. */
export function StageHeader({ actions, children }: { actions?: React.ReactNode; children: React.ReactNode }) {
  const { snap, cycle, lead } = useAtp(); const { tz } = useApp(); const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: tz });
  const n = snap.applicants.length, reached = (r: Round) => snap.applicants.filter(a => ROUNDS.indexOf(a.round) >= ROUNDS.indexOf(r)).length;
  const at = cycle.round === 'done' ? 4 : cycle.round === 'behavioral' ? 3 : cycle.round === 'technical' ? 2 : snap.assignments.length || cycle.released || (cycle.published && Date.now() > +new Date(cycle.closesAt)) ? 1 : 0;
  // Before a round happens, show roughly how many people the default cuts would leave.
  const t0 = at < 2 ? Math.max(cycle.targetSize, Math.round(n * DEFAULT_KEEP.application)) : reached('technical'), b0 = at < 3 ? Math.max(cycle.targetSize, Math.round(t0 * DEFAULT_KEEP.technical)) : reached('behavioral');
  const asg = snap.assignments.filter(a => a.round === cycle.round && !a.recused), done = asg.filter(a => a.submittedAt).length;
  const cov = cycle.round === 'technical' || cycle.round === 'behavioral' ? coverage(snap, cycle.round) : null, full = cov?.filter(c => c.complete).length ?? 0;
  const pct = cov ? cov.length ? Math.round(full / cov.length * 100) : 0 : asg.length ? Math.round(done / asg.length * 100) : 0;
  const steps = [
    { label: 'Applications', sub: !cycle.published && !n ? 'Draft' : at > 0 ? `${n} in` : Date.now() < +new Date(cycle.opensAt) ? `Opens ${day(cycle.opensAt)}` : `${n} in, closes ${day(cycle.closesAt)}` },
    { label: 'Reading', sub: at === 1 ? cycle.released ? `${pct}% done` : 'Not released' : at > 1 ? `${n} read` : 'Two readers each' },
    { label: 'Technical', sub: at === 2 ? `${full} of ${t0} done` : at < 2 ? n ? `About ${t0}` : 'Interview' : `${t0} people` },
    { label: 'Behavioral', sub: at === 3 ? `${full} of ${b0} done` : at < 3 ? n ? `About ${b0}` : 'Interview' : `${b0} people` },
    { label: 'Class', sub: at === 4 ? `${snap.applicants.filter(a => a.outcome === 'accepted').length} chosen` : `${cycle.targetSize} places` }];
  return <header className="atp-head">
    <div className="atp-title"><h1>{cycle.name} ATP</h1>{!lead && <span className="muted">{!cycle.published && !n ? 'Draft. Tell the leads what you think.' : "You're a reader this cycle"}</span>}<span className="spacer" />{actions}</div>
    <ol className="atp-stages" aria-label="Stages">{steps.map((s, i) => <li key={s.label} className={i < at ? 'past' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}>
      <span className="g-bar"><i style={{ width: i < at || (i === at && (i === 0 || i === 4)) ? '100%' : i === at ? `${cycle.released ? Math.max(4, pct) : 4}%` : 0 }} /></span><strong>{s.label}</strong><small>{s.sub}</small></li>)}</ol>
    {children}
  </header>;
}

export function OverviewTab() {
  const { snap, cycle } = useAtp();
  const planned = cycle.round === 'application' && !cycle.released && snap.assignments.some(a => a.round === cycle.round && !a.recused);
  return <>
    <NextStep />
    {planned && <Plan round={cycle.round as Round} />}
    {(cycle.round === 'technical' || cycle.round === 'behavioral') && <Coverage round={cycle.round} />}
    {cycle.released && cycle.round !== 'done' && <ReaderProgress round={cycle.round} />}
    {cycle.round === 'done' && <ClassList />}
  </>;
}

/** Who has been interviewed by whom. Scores aren't shown here, only whether they're in. */
function Coverage({ round }: { round: Round }) {
  const { api, snap, run, busy, open } = useAtp(); const name = useNames(); const { tz } = useApp();
  const [all, setAll] = React.useState(false), list = coverage(snap, round), left = list.filter(c => !c.complete), shown = all ? list : left;
  return <Section title="Interview scores" id="atp-cov" aside={<div className="views" role="group" aria-label="Show"><button className={`view ${all ? '' : 'on'}`} aria-pressed={!all} onClick={() => setAll(false)}>Unfinished <span>{left.length}</span></button><button className={`view ${all ? 'on' : ''}`} aria-pressed={all} onClick={() => setAll(true)}>Everyone <span>{list.length}</span></button></div>}>
    {!shown.length ? <p className="muted">Every applicant has their scores.</p> : <ul className="atp-cov">{shown.map(({ a, asg, done, complete }) => <li key={a.id}>
      <button className="row-open" onClick={() => open(a.id)}><strong>{a.name}</strong><small className="muted">{interviewTime(a, round) ? fmtDateTime(interviewTime(a, round), tz) : 'No time set'}</small></button>
      <span className="atp-who2">{asg.map(x => <span key={x.id} className={x.submittedAt ? 'in' : ''}><Icon name={x.submittedAt ? 'check' : 'clock'} size={13} />{name(x.reviewerId)}{!x.submittedAt && <button className="icon-btn" disabled={busy} aria-label={`Remove ${name(x.reviewerId)}'s unfinished score for ${a.name}`} title="Remove this unfinished score" onClick={() => run(() => api.dropInterview(x.id), 'Unfinished score removed.')}><Icon name="x" size={12} /></button>}</span>)}
        {!asg.length && <span className="none">No interviewer yet</span>}{asg.length === 1 && !complete && <span className="none">Needs one more</span>}</span>
      <span>{!complete && done === 1 && asg.length === 1 && <Button size="sm" variant="ghost" disabled={busy} title="Use when only one exec could make the interview" onClick={() => run(() => api.acceptSingle(a.id), 'One score accepted for this applicant.')}>Accept one score</Button>}</span></li>)}</ul>}
  </Section>;
}

/** The lead checks who gets whom before anyone else can see it. */
function Plan({ round }: { round: Round }) {
  const { api, snap, cycle, run, busy, open } = useAtp(); const name = useNames();
  const asg = snap.assignments.filter(a => a.round === round && !a.recused), app = new Map(snap.applicants.map(a => [a.id, a] as const));
  const people = [...new Set([...cycle.reviewerIds, ...asg.map(a => a.reviewerId)])].map(id => ({ id, list: asg.filter(a => a.reviewerId === id).sort((a, b) => app.get(a.applicantId)!.name.localeCompare(app.get(b.applicantId)!.name)) }));
  const partner = (a: { applicantId: string; reviewerId: string }) => { const o = asg.filter(x => x.applicantId === a.applicantId && x.reviewerId !== a.reviewerId).map(x => name(x.reviewerId).split(' ')[0]); return o.length > 2 ? 'everyone' : o.join(', '); };
  return <Section title="Planned lists" id="atp-plan" aside={<Button size="sm" icon="refresh" disabled={busy} onClick={() => run(() => api.clearPlan(cycle.id), 'Plan cleared. Assign again to get a new mix.')}>Start over</Button>}>
    <p className="muted small">Only leads can see this. Open a name to move an applicant, for example when a reader knows them.</p>
    <div className="atp-plan">{people.map(p => <details key={p.id}><summary><span className="avatar" aria-hidden="true">{name(p.id).split(' ').map(x => x[0]).join('').slice(0, 2)}</span><strong>{name(p.id)}</strong><span className="muted">{plural(p.list.length, round === 'application' ? 'read' : 'interview')}</span></summary>
      <ul>{p.list.map(a => <li key={a.id}><button className="row-open" onClick={() => open(a.applicantId)}>{app.get(a.applicantId)!.name}</button><small className="muted">with {partner(a)}</small>
        <select className="input input-sm" aria-label={`Move ${app.get(a.applicantId)!.name}`} value="" disabled={busy} onChange={e => run(() => api.swap(a.id, e.target.value), `Moved to ${name(e.target.value)}.`)}><option value="">Move to…</option>{people.filter(x => !asg.some(y => y.applicantId === a.applicantId && y.reviewerId === x.id)).map(x => <option key={x.id} value={x.id}>{name(x.id)}</option>)}</select></li>)}</ul></details>)}</div>
  </Section>;
}

function NextStep() {
  const { api, snap, cycle, run, busy, setTab } = useAtp();
  const { tz, toast, me } = useApp();
  const [practice, setPractice] = React.useState(3);
  const r = cycle.round, inRound = snap.applicants.filter(a => a.outcome === 'active' && a.round === r);
  const asg = snap.assignments.filter(a => a.round === r && !a.recused && inRound.some(p => p.id === a.applicantId));
  const unassigned = inRound.filter(p => !asg.some(a => a.applicantId === p.id));
  const left = asg.filter(a => !a.submittedAt).length, mine = asg.filter(a => !a.submittedAt && a.reviewerId === me.id).length;
  const planning = asg.length > 0 && !unassigned.length && !cycle.released;
  const cov = r === 'technical' || r === 'behavioral' ? coverage(snap, r) : null, short = cov?.filter(c => !c.complete).length ?? 0;
  const emails = pendingBatches(snap), readers = cycle.reviewerIds.length;
  const copy = () => navigator.clipboard.writeText(applyLink(api.demo)).then(() => toast({ text: 'Application link copied.' }), () => toast({ text: applyLink(api.demo) }));
  let title: string, body: React.ReactNode, action: React.ReactNode = null;
  if (r === 'done') {
    title = emails.length ? 'The class is set. Tell everyone.' : 'This cycle is finished'; body = emails.length ? 'Send the offers and the final-round emails.' : 'Everyone has been told. You can delete applications in Setup when you no longer need them.';
    action = emails.length ? <Button variant="primary" onClick={() => setTab('emails')}>Go to emails</Button> : null;
  } else if (r === 'application' && !cycle.published && !snap.applicants.length) {
    title = 'Check the setup, then publish the form'; body = 'Look over the dates, questions, rubric and readers. Applicants can\'t see anything until you publish.';
    action = <Button variant="primary" onClick={() => setTab('setup')}>Go to setup</Button>;
  } else if (cycleOpen(cycle)) {
    title = `Applications are open until ${fmtDateTime(cycle.closesAt, tz)}`; body = <>{plural(snap.applicants.length, 'application')} so far. Reading starts after the deadline, so nobody can change an answer once it's been scored.</>;
    action = <span className="row-gap wrap"><Button onClick={() => setTab('setup')}>Change dates</Button><Button variant="primary" icon="link" onClick={copy}>Copy application link</Button></span>;
  } else if (r === 'application' && cycle.published && Date.now() < +new Date(cycle.opensAt)) {
    title = `Applications open ${fmtDateTime(cycle.opensAt, tz)}`; body = 'The link already works and shows the opening time.'; action = <span className="row-gap wrap"><Button onClick={() => setTab('setup')}>Change dates</Button><Button icon="link" onClick={copy}>Copy application link</Button></span>;
  } else if (!inRound.length) {
    title = 'No applications came in'; body = 'Extend the deadline in Setup, or import responses from a spreadsheet.'; action = <Button onClick={() => setTab('setup')}>Go to setup</Button>;
  } else if (cov && short) {
    title = `${plural(short, 'applicant')} still ${short === 1 ? 'needs' : 'need'} interview scores`; body = 'Interviewers pick who they interviewed in the Interviews tab. An applicant is finished once two people have scored them.';
    action = <Button variant="primary" onClick={() => setTab('score')}>{mine ? 'Finish my scores' : 'Score an interview'}</Button>;
  } else if (!cov && unassigned.length) {
    const shared = Math.min(practice, unassigned.length);
    const each = readers ? Math.round(((unassigned.length - shared) * Math.min(2, readers) + shared * readers) / readers) : 0;
    title = `Assign ${plural(unassigned.length, 'application')} to readers`;
    body = readers < 2 ? 'Choose at least two readers in Setup first.' : <>
      Every application gets two readers. The deadline has passed, and dates lock once you plan. That's about <strong>{each} per person</strong> across {readers} exec.
      {<label className="atp-practice">Have all {readers} readers score the same <input className="input input-sm" type="number" min={0} max={10} value={practice} onChange={e => setPractice(Math.max(0, Math.min(10, +e.target.value || 0)))} aria-label="Shared applications" /> first, so you can compare standards early</label>}</>;
    action = readers < 2 ? <Button variant="primary" onClick={() => setTab('setup')}>Choose readers</Button> : <Button variant="primary" disabled={busy} onClick={() => {
      run(() => api.assign(cycle.id, planReads(unassigned.map(a => a.id), cycle.reviewerIds, { practice: shared })), 'Draft lists are ready to check.');
    }}>{'Plan reading lists'}</Button>;
  } else if (planning) {
    const per = readers ? Math.round(asg.length / new Set(asg.map(a => a.reviewerId)).size) : 0;
    title = `Ready to release: about ${per} each`; body = 'Check the lists below. Readers see nothing until you release.';
    action = <Button variant="primary" icon="users" disabled={busy} onClick={() => run(() => api.release(cycle.id), 'Released. Readers can start now.')}>Release to {plural(new Set(asg.map(a => a.reviewerId)).size, 'reader')}</Button>;
  } else if (left) {
    const w = ['read', 'reads'];
    title = mine ? `You have ${plural(mine, w[0], w[1])} left` : 'You\'re done. Waiting on other exec.';
    body = `${plural(left, w[0], w[1])} left across the team. An applicant's scores unlock once both readers finish.`;
    action = mine ? <Button variant="primary" onClick={() => setTab('score')}>Start reading</Button> : null;
  } else {
    title = 'All scores are in'; body = r === 'behavioral' ? `Choose the final ${cycle.targetSize}.` : 'Review the ranking and set the cut line.';
    action = <Button variant="primary" onClick={() => setTab('ranking')}>Review ranking</Button>;
  }
  return <>
    <section className="atp-next"><div><h2>{title}</h2><div className="atp-next-body">{body}</div></div>{action}</section>
    {emails.length > 0 && r !== 'done' && <div className="callout warn"><Icon name="alert" /><div><strong>{plural(emails.reduce((t, b) => t + b.pending.length, 0), 'applicant hasn\'t', 'applicants haven\'t')} been told about the last cut.</strong> <button className="linkish" onClick={() => setTab('emails')}>Go to emails</button></div></div>}
  </>;
}

function ReaderProgress({ round }: { round: Round }) {
  const { api, snap, cycle, run, busy } = useAtp(); const name = useNames(); const { toast } = useApp();
  const stats = readerStats(snap, round).sort((a, b) => a.done / a.assigned - b.done / b.assigned);
  if (!stats.length) return null;
  const todo = stats.filter(x => x.done < x.assigned);
  const note = `Your ${cycle.name} ATP ${round === 'application' ? 'applications' : 'interview scores'} are ready: ${api.demo ? 'https://uwig-recruiting.vercel.app' : location.origin}/#applicants\n\n${todo.length ? 'Still to do:\n' + todo.map(x => `${name(x.reviewerId)}: ${x.assigned - x.done} left`).join('\n') : 'Everyone is finished. Thank you!'}`;
  const short = round === 'application' ? [] : coverage(snap, round).filter(c => !c.complete);
  const message = round === 'application' ? note : `${cycle.name} ATP interviews: ${short.length ? `${plural(short.length, 'applicant')} still ${short.length === 1 ? 'needs' : 'need'} scores` : 'every applicant has their scores. Thank you!'}\n\nPick who you interviewed and add your score here: ${api.demo ? 'https://uwig-recruiting.vercel.app' : location.origin}/#applicants`;
  const outliers = stats.filter(s => s.done >= 8 && Math.abs(s.effect ?? 0) >= 0.75);
  const rows = rankRound(snap, round).filter(r => r.applicant.outcome === 'active' && r.gap >= 2.5).length;
  return (
    <Section title={round === 'application' ? 'Readers' : 'Interviewers'} aside={<Button size="sm" icon="file" onClick={() => navigator.clipboard.writeText(message).then(() => toast({ text: 'Message copied. Paste it in Teams.' }), () => toast({ text: 'Your browser blocked copying.', tone: 'error' }))}>Copy Teams reminder</Button>} id="atp-readers">
      <div className="table-wrap"><table className="table atp-readers">
        <thead><tr><th>Exec</th><th>Finished</th><th className="num">Average given</th><th>Compared with co-readers</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{stats.map(s => {
          const open = snap.assignments.filter(a => a.round === round && a.reviewerId === s.reviewerId && !a.recused && !a.submittedAt);
          const e = s.effect;
          return <tr key={s.reviewerId}><td className="cell-strong">{name(s.reviewerId)}</td>
            <td><div className="atp-prog"><Progress value={s.done} max={s.assigned} label={`${name(s.reviewerId)} progress`} /><span>{s.done} of {s.assigned}</span></div></td>
            <td className="num">{s.mean?.toFixed(1) ?? '–'}</td>
            <td>{e === undefined ? <span className="muted">Shows once co-readers finish</span> : Math.abs(e) < 0.4 ? <span className="muted">In line</span> : <Badge tone={Math.abs(e) >= 0.75 ? 'amber' : 'neutral'}>{Math.abs(e).toFixed(1)} {e > 0 ? 'higher' : 'lower'}</Badge>}</td>
            <td className="num">{round === 'application' && open.length > 0 && cycle.reviewerIds.length > 2 && <Button size="sm" variant="ghost" disabled={busy} title="Hands unfinished reads to the least busy readers" onClick={() => run(async () => { for (const a of open) await api.reassign(a.id); }, 'Unfinished reads moved to other exec.')}>Hand off {open.length}</Button>}</td></tr>;
        })}</tbody></table></div>
      {outliers.length > 0 && <div className="callout"><Icon name="info" /><div>{outliers.map(o => name(o.reviewerId)).join(' and ')} {outliers.length > 1 ? 'score' : 'scores'} the same applicants noticeably {outliers.length > 1 ? 'differently from' : (outliers[0].effect! > 0 ? 'higher than' : 'lower than')} co-readers. {cycle.adjustReaders ? 'Reader correction is on, so rankings already account for this.' : 'Turn on reader correction in Ranking to see whether it changes who advances.'}</div></div>}
      {rows > 0 && <p className="muted small">{plural(rows, 'applicant has', 'applicants have')} readers 2.5 or more points apart. You can add another reader from Ranking.</p>}
    </Section>
  );
}

function ClassList() {
  const { snap, open } = useAtp();
  const list = snap.applicants.filter(a => a.outcome === 'accepted').sort((a, b) => a.name.localeCompare(b.name));
  return <Section title={`The class (${list.length})`} id="atp-class"><ul className="atp-class">{list.map(a => <li key={a.id}><button onClick={() => open(a.id)}><strong>{a.name}</strong><span>{[a.major, a.classYear].filter(Boolean).join(', ')}</span></button></li>)}</ul></Section>;
}
