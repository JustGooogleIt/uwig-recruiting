import React from 'react';
import { useApp } from '../app/store';
import { Badge, Button, Icon, Progress, Section } from '../ui/kit';
import { fmtDateTime } from '../domain/time';
import { useAtp, useNames, plural } from './context';
import { cycleOpen, planReads, rankRound, readerStats } from './scoring';
import { DEFAULT_KEEP } from './defaults';
import { ROUNDS, ROUND_LABEL } from './types';
import type { Round } from './types';
import { pendingBatches } from './emails';

export const applyLink = (demo?: boolean) => demo ? 'https://uwig-recruiting.vercel.app/apply' : `${location.origin}/apply`;

export function OverviewTab() {
  const { snap, cycle } = useAtp();
  const reached = (r: Round) => snap.applicants.filter(a => ROUNDS.indexOf(a.round) >= ROUNDS.indexOf(r)).length;
  const now = ROUNDS.indexOf(cycle.round as Round);
  const steps = [
    { label: 'Applied', n: snap.applicants.length, on: cycle.round === 'application', past: now !== 0 },
    { label: 'Technical interview', n: cycle.round === 'application' ? undefined : reached('technical'), on: cycle.round === 'technical', past: now > 1 || now < 0 },
    { label: 'Behavioral interview', n: now === 2 || cycle.round === 'done' ? reached('behavioral') : undefined, on: cycle.round === 'behavioral', past: now < 0 },
    { label: 'ATP class', n: cycle.round === 'done' ? snap.applicants.filter(a => a.outcome === 'accepted').length : undefined, on: cycle.round === 'done', past: false },
  ];
  const max = Math.max(1, snap.applicants.length);
  // Before a round happens, show roughly how many people the default cuts would leave.
  const t0 = cycle.round === 'application' ? Math.max(cycle.targetSize, Math.round(snap.applicants.length * DEFAULT_KEEP.application)) : reached('technical');
  const guess = [0, t0, Math.max(cycle.targetSize, Math.round(t0 * DEFAULT_KEEP.technical)), cycle.targetSize];
  return <>
    <NextStep />
    <ol className="atp-funnel" aria-label="Applicants at each stage">
      {steps.map((s, i) => (
        <li key={s.label} className={s.on ? 'on' : s.past ? 'past' : ''} aria-current={s.on ? 'step' : undefined}>
          <span className={`f-bar ${s.n === undefined ? 'plan' : ''}`} style={{ height: `${Math.min(100, Math.max(6, ((s.n ?? guess[i]) / max) * 100))}%` }} />
          <span className="f-n">{s.n ?? <span className="muted">{i === 3 ? '' : '~'}{snap.applicants.length ? guess[i] : i === 3 ? guess[i] : '–'}</span>}</span>
          <span className="f-l">{s.label}{s.n === undefined ? i === 3 ? ' (goal)' : ' (planned)' : ''}</span>
        </li>
      ))}
    </ol>
    {cycle.round !== 'done' && <ReaderProgress round={cycle.round} />}
    {cycle.round === 'done' && <ClassList />}
  </>;
}

function NextStep() {
  const { api, snap, cycle, run, busy, setTab } = useAtp();
  const { tz, toast, me } = useApp();
  const [practice, setPractice] = React.useState(3);
  const r = cycle.round, inRound = snap.applicants.filter(a => a.outcome === 'active' && a.round === r);
  const asg = snap.assignments.filter(a => a.round === r && !a.recused && inRound.some(p => p.id === a.applicantId));
  const unassigned = inRound.filter(p => !asg.some(a => a.applicantId === p.id));
  const left = asg.filter(a => !a.submittedAt).length, mine = asg.filter(a => !a.submittedAt && a.reviewerId === me.id).length;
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
    action = <Button variant="primary" icon="link" onClick={copy}>Copy application link</Button>;
  } else if (r === 'application' && cycle.published && Date.now() < +new Date(cycle.opensAt)) {
    title = `Applications open ${fmtDateTime(cycle.opensAt, tz)}`; body = 'The link already works and shows the opening time.'; action = <Button icon="link" onClick={copy}>Copy application link</Button>;
  } else if (!inRound.length) {
    title = 'No applications came in'; body = 'Extend the deadline in Setup, or import responses from a spreadsheet.'; action = <Button onClick={() => setTab('setup')}>Go to setup</Button>;
  } else if (unassigned.length) {
    const app = r === 'application', shared = app ? Math.min(practice, unassigned.length) : 0;
    const each = readers ? Math.round(((unassigned.length - shared) * Math.min(2, readers) + shared * readers) / readers) : 0;
    title = app ? `Assign ${plural(unassigned.length, 'application')} to readers` : `Assign interviewers for ${plural(unassigned.length, 'applicant')}`;
    body = readers < 2 ? 'Choose at least two readers in Setup first.' : <>
      Everyone gets two {app ? 'readers' : 'interviewers, new to them where possible'}. That's about <strong>{each} per person</strong> across {readers} exec.
      {app && <label className="atp-practice">Have all {readers} readers score the same <input className="input input-sm" type="number" min={0} max={10} value={practice} onChange={e => setPractice(Math.max(0, Math.min(10, +e.target.value || 0)))} aria-label="Shared applications" /> first, so you can compare standards early</label>}</>;
    action = readers < 2 ? <Button variant="primary" onClick={() => setTab('setup')}>Choose readers</Button> : <Button variant="primary" disabled={busy} onClick={() => {
      const prior = new Map<string, Set<string>>();
      for (const a of snap.assignments) if (a.round !== r) prior.set(a.applicantId, (prior.get(a.applicantId) ?? new Set()).add(a.reviewerId));
      run(() => api.assign(cycle.id, planReads(unassigned.map(a => a.id), cycle.reviewerIds, { practice: shared, prior })), app ? 'Readers assigned.' : 'Interviewers assigned.');
    }}>{app ? 'Assign readers' : 'Assign interviewers'}</Button>;
  } else if (left) {
    const w = r === 'application' ? ['read', 'reads'] : ['interview score', 'interview scores'];
    title = mine ? `You have ${plural(mine, w[0], w[1])} left` : 'You\'re done. Waiting on other exec.';
    body = `${plural(left, w[0], w[1])} left across the team. You'll see other people's scores for an applicant once everyone assigned has submitted.`;
    action = mine ? <Button variant="primary" onClick={() => setTab('score')}>{r === 'application' ? 'Start reading' : 'Score interviews'}</Button> : null;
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
  const { api, snap, cycle, run, busy } = useAtp(); const name = useNames();
  const stats = readerStats(snap, round).sort((a, b) => a.done / a.assigned - b.done / b.assigned);
  if (!stats.length) return null;
  const outliers = stats.filter(s => s.done >= 8 && Math.abs(s.effect ?? 0) >= 0.75);
  const rows = rankRound(snap, round).filter(r => r.applicant.outcome === 'active' && r.gap >= 2.5).length;
  return (
    <Section title={round === 'application' ? 'Readers' : 'Interviewers'} aside={<span className="muted small">{ROUND_LABEL[round]}</span>} id="atp-readers">
      <div className="table-wrap"><table className="table atp-readers">
        <thead><tr><th>Exec</th><th>Finished</th><th className="num">Average given</th><th>Compared with co-readers</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{stats.map(s => {
          const open = snap.assignments.filter(a => a.round === round && a.reviewerId === s.reviewerId && !a.recused && !a.submittedAt);
          const e = s.effect;
          return <tr key={s.reviewerId}><td className="cell-strong">{name(s.reviewerId)}</td>
            <td><div className="atp-prog"><Progress value={s.done} max={s.assigned} label={`${name(s.reviewerId)} progress`} /><span>{s.done} of {s.assigned}</span></div></td>
            <td className="num">{s.mean?.toFixed(1) ?? '–'}</td>
            <td>{e === undefined ? <span className="muted">Shows once co-readers finish</span> : Math.abs(e) < 0.4 ? <span className="muted">In line</span> : <Badge tone={Math.abs(e) >= 0.75 ? 'amber' : 'neutral'}>{Math.abs(e).toFixed(1)} {e > 0 ? 'higher' : 'lower'}</Badge>}</td>
            <td className="num">{open.length > 0 && cycle.reviewerIds.length > 2 && <Button size="sm" variant="ghost" disabled={busy} title="Hands unfinished reads to the least busy readers" onClick={() => run(async () => { for (const a of open) await api.reassign(a.id); }, 'Unfinished reads moved to other exec.')}>Hand off {open.length}</Button>}</td></tr>;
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
