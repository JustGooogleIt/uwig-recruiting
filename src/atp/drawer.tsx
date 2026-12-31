import React from 'react';
import { useApp } from '../app/store';
import { Badge, Button, Drawer, Modal } from '../ui/kit';
import { fmtDateTime } from '../domain/time';
import { fmt1, useAtp, useNames } from './context';
import { ApplicationView, useDetail } from './score';
import { rankRound } from './scoring';
import { NoteFiles } from './files';
import { ROUNDS, ROUND_LABEL } from './types';

export function ApplicantDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { api, snap, cycle, run, lead } = useAtp(); const { tz } = useApp(); const name = useNames();
  const { detail, err } = useDetail(id); const [change, setChange] = React.useState<'withdrawn' | 'active' | 'accepted' | null>(null);
  const a = snap.applicants.find(x => x.id === id); if (!a) return null;
  const rounds = ROUNDS.slice(0, ROUNDS.indexOf(a.round) + 1).reverse(), log = snap.decisions.filter(d => d.applicantId === id).sort((x, y) => y.createdAt.localeCompare(x.createdAt));
  const VERB = { advance: 'Advanced', reject: 'Declined', accept: 'Added to the class', withdraw: 'Withdrew', reinstate: 'Brought back' };
  return <Drawer title={a.name} eyebrow={[a.major, a.classYear && `Class of ${a.classYear}`].filter(Boolean).join(' · ')} onClose={onClose} actions={<>
    <Badge tone={a.outcome === 'accepted' ? 'green' : a.outcome === 'active' ? 'purple' : 'neutral'}>{a.outcome === 'accepted' ? 'In the class' : a.outcome === 'active' ? ROUND_LABEL[a.round] : a.outcome === 'rejected' ? 'Declined' : 'Withdrew'}</Badge>
    <span className="small muted selectable">{a.email}</span><span className="spacer" />
    {lead && (a.outcome === 'active' || a.outcome === 'accepted') && <Button size="sm" variant="ghost" onClick={() => setChange('withdrawn')}>Mark withdrawn</Button>}
    {lead && a.outcome === 'withdrawn' && a.round === cycle.round && <Button size="sm" onClick={() => setChange('active')}>Bring back</Button>}
    {lead && cycle.round === 'done' && a.round === 'behavioral' && (a.outcome === 'rejected' || a.outcome === 'withdrawn') && <Button size="sm" onClick={() => setChange('accepted')}>Add to class</Button>}</>}>
    {rounds.map(r => {
      const asg = snap.assignments.filter(x => x.applicantId === id && x.round === r && !x.recused); if (!asg.length) return null;
      const row = rankRound(snap, r).find(x => x.applicant.id === id), crit = cycle.rubric[r];
      return <section key={r} className="panel-sec"><h3>{ROUND_LABEL[r]}{row?.roundScore !== undefined && <Badge tone="purple">{fmt1(row.roundScore)}</Badge>}</h3>
        <div className="table-wrap"><table className="table atp-crit"><thead><tr><th>Category</th>{asg.map(x => <th key={x.id} className="num">{name(x.reviewerId).split(' ')[0]}</th>)}</tr></thead>
          <tbody>{crit.map(c => <tr key={c.key}><td>{c.label}</td>{asg.map(x => <td key={x.id} className="num">{(x.submittedAt && snap.scores.find(s => s.assignmentId === x.id)?.scores[c.key]) || <span className="muted" title={x.submittedAt ? 'Hidden for now' : 'Not scored yet'}>{x.submittedAt ? 'Hidden' : '–'}</span>}</td>)}</tr>)}</tbody></table></div>
        {asg.map(x => { const s = x.submittedAt && snap.scores.find(z => z.assignmentId === x.id); return s && (s.note || snap.files.some(f => f.assignmentId === x.id)) ? <blockquote key={x.id} className="atp-quote">{s.note && <p>{s.note}</p>}<NoteFiles assignmentId={x.id} /><cite>{name(x.reviewerId)}</cite></blockquote> : null; })}</section>;
    })}
    {log.length > 0 && <section className="panel-sec"><h3>Decisions</h3><ul className="plain-list small">{log.map(d => <li key={d.id}><strong>{VERB[d.decision]}</strong> after {ROUND_LABEL[d.round].toLowerCase()}{d.rank ? `, ranked ${d.rank} with ${fmt1(d.score)}` : ''}. <span className="muted">{name(d.decidedBy)}, {fmtDateTime(d.createdAt, tz)}</span>{d.reason && <div>Reason: {d.reason}</div>}</li>)}</ul></section>}
    <ApplicationView a={a} detail={detail} err={err} compact />
    {change && <Outcome what={change} who={a.name} onClose={() => setChange(null)} onSave={why => { setChange(null); run(() => api.setOutcome(id, change, why), 'Updated.'); }} />}
  </Drawer>;
}
function Outcome({ what, who, onClose, onSave }: { what: 'withdrawn' | 'active' | 'accepted'; who: string; onClose: () => void; onSave: (w: string) => void }) {
  const [why, setWhy] = React.useState(''), title = what === 'withdrawn' ? `Mark ${who} as withdrawn?` : what === 'active' ? `Bring back ${who}?` : `Add ${who} to the class?`, need = what === 'accepted';
  return <Modal title={title} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={need && why.trim().length < 3} onClick={() => onSave(why)}>{what === 'withdrawn' ? 'Mark withdrawn' : what === 'active' ? 'Bring back' : 'Add to class'}</Button></>}>
    <label className="field"><span className="label">Reason{!need && <span className="opt"> optional</span>}</span><textarea className="input" rows={2} value={why} onChange={e => setWhy(e.target.value)} maxLength={500} /></label></Modal>;
}
