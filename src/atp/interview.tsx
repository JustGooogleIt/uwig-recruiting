// Interviews aren't assigned. Whoever ran one picks the applicant here, scores them and attaches notes.
import React from 'react';
import { useApp } from '../app/store';
import { Empty, Icon } from '../ui/kit';
import { fmtDateTime } from '../domain/time';
import { byline, plural, useAtp } from './context';
import { Reader } from './score';
import { scoresNeeded } from './scoring';
import type { Applicant, Round, Snapshot } from './types';

export const interviewTime = (a: Applicant, r: Round) => r === 'technical' ? a.technicalAt : r === 'behavioral' ? a.behavioralAt : undefined;
export function coverage(s: Snapshot, r: Round) {
  return s.applicants.filter(a => a.outcome === 'active' && a.round === r).map(a => {
    const asg = s.assignments.filter(x => x.applicantId === a.id && x.round === r && !x.recused), done = asg.filter(x => x.submittedAt).length;
    return { a, asg, done, complete: done === asg.length && done >= scoresNeeded(a, r) };
  }).sort((x, y) => (interviewTime(x.a, r) ?? '9').localeCompare(interviewTime(y.a, r) ?? '9') || x.a.name.localeCompare(y.a.name));
}

export function InterviewTab() {
  const { api, snap, cycle, run, busy, lead } = useAtp(); const { me, tz } = useApp();
  const r = cycle.round as Round, all = React.useMemo(() => coverage(snap, r), [snap, r]);
  const mine = all.filter(c => c.asg.some(x => x.reviewerId === me.id)), free = all.filter(c => !mine.includes(c) && !(lead && c.complete));
  const [cur, setCur] = React.useState<string | null>(null);
  const idOf = (c: typeof all[0]) => c.asg.find(x => x.reviewerId === me.id)!;
  const at = mine.find(c => c.a.id === cur) ?? mine.find(c => !idOf(c).submittedAt) ?? null;
  const groups: [string, typeof all][] = [['No interviewer yet', free.filter(c => !c.asg.length)], ['One interviewer so far', free.filter(c => c.asg.length === 1)], ['Two or more already', free.filter(c => c.asg.length > 1)]];
  const label = (c: typeof all[0]) => `${c.a.name}${interviewTime(c.a, r) ? `, ${fmtDateTime(interviewTime(c.a, r), tz)}` : ''}`;
  const pick = async (id: string) => { if (id && await run(() => api.startInterview(id))) setCur(id); };
  return <>
    <div className="atp-pick"><label htmlFor="iv-who">Who are you interviewing?</label>
      <select id="iv-who" className="input" value="" disabled={busy || !free.length} onChange={e => pick(e.target.value)}><option value="">{free.length ? 'Choose an applicant' : 'Everyone is covered'}</option>
        {groups.filter(g => g[1].length).map(([t, list]) => <optgroup key={t} label={`${t} (${list.length})`}>{list.map(c => <option key={c.a.id} value={c.a.id}>{label(c)}</option>)}</optgroup>)}</select>
      <span className="muted small">Each interviewer picks the applicant and scores separately. Two scores finish an applicant.</span></div>
    {!mine.length ? <Empty title="You haven't picked anyone yet" icon="mic">Choose the person you're about to interview. Their application, the questions and your score sheet open here.</Empty>
      : <div className="atp-read">
        <aside className="atp-queue" aria-label="Your interviews"><div className="atp-queue-head"><strong>{plural(mine.length, 'interview')}, {mine.filter(c => idOf(c).submittedAt).length} scored</strong></div>
          <ol>{mine.map(c => <li key={c.a.id}><button className={at?.a.id === c.a.id ? 'on' : ''} aria-current={at?.a.id === c.a.id || undefined} onClick={() => setCur(c.a.id)}><span className={`atp-dot ${idOf(c).submittedAt ? 'done' : ''}`}>{idOf(c).submittedAt && <Icon name="check" size={11} />}</span><span><span>{c.a.name}</span><small>{interviewTime(c.a, r) ? fmtDateTime(interviewTime(c.a, r), tz) : byline(c.a)}</small></span></button></li>)}</ol></aside>
        {at ? <Reader key={idOf(at).id} asg={idOf(at)} a={at.a} round={r} onNext={() => { setCur(null); window.scrollTo({ top: 0 }); }} />
          : <Empty title="All your interviews are scored" icon="check">Pick the next person above, or any name in your list to look back.</Empty>}
      </div>}
  </>;
}
