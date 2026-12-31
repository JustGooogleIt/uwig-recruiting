// Ranking and the cut line. The score decides; exec can override one person at a time, with a reason on record.
import React from 'react';
import { Badge, Button, Confirm, Empty, Icon, Modal, SearchInput, useMedia } from '../ui/kit';
import { useApp } from '../app/store';
import { byline, fmt1, plural, useAtp, useNames } from './context';
import { DEFAULT_KEEP } from './defaults';
import { GAP_FLAG, rankRound, round2, wordCount } from './scoring';
import type { Row } from './scoring';
import { ROUNDS, ROUND_LABEL } from './types';
import type { Round } from './types';

type Overrides = Record<string, { up: boolean; reason: string }>;
const drafts = new Map<string, { keep?: number; over: Overrides }>();   // survives switching tabs

export function RankingTab() {
  const { api, snap, cycle, run, busy, open, setTab } = useAtp(); const { toast } = useApp(); const name = useNames();
  const current: Round = cycle.round === 'done' ? 'behavioral' : cycle.round;
  const [round, setRound] = React.useState<Round>(current);
  const live = round === cycle.round, key = cycle.id + round;
  const [keep, setKeepRaw] = React.useState<number | undefined>(drafts.get(key)?.keep), [over, setOverRaw] = React.useState<Overrides>(drafts.get(key)?.over ?? {});
  const [ask, setAsk] = React.useState<{ row: Row; up: boolean } | null>(null), [closing, setClosing] = React.useState(false), [undo, setUndo] = React.useState(false), [q, setQ] = React.useState('');
  const narrow = useMedia('(max-width: 760px)');
  React.useEffect(() => { const d = drafts.get(key); setKeepRaw(d?.keep); setOverRaw(d?.over ?? {}); }, [key]);
  const setKeep = (n: number) => { drafts.set(key, { keep: n, over }); setKeepRaw(n); };
  const setOver = (o: Overrides) => { drafts.set(key, { keep, over: o }); setOverRaw(o); };
  const all = React.useMemo(() => rankRound(snap, round), [snap, round]);
  const flipped = React.useMemo(() => rankRound(snap, round, !cycle.adjustReaders), [snap, round, cycle.adjustReaders]);
  const rows = all.filter(r => r.overall !== undefined), waiting = all.length - rows.length;
  const goal = round === 'behavioral' ? cycle.targetSize : Math.max(cycle.targetSize, Math.round(all.length * DEFAULT_KEEP[round]));
  const n = Math.min(keep ?? goal, rows.length);
  const outcome = new Map(snap.decisions.filter(d => d.round === round && d.decision !== 'withdraw' && d.decision !== 'reinstate').sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(d => [d.applicantId, d] as const));
  const natural = new Set(rows.slice(0, n).map(r => r.applicant.id));
  const isIn = (id: string) => live ? over[id]?.up ?? natural.has(id) : ['advance', 'accept'].includes(outcome.get(id)?.decision ?? '');
  const picked = rows.filter(r => isIn(r.applicant.id)), lineScore = rows[n - 1]?.overall;
  const tied = live && n < rows.length && lineScore !== undefined && round2(rows[n].overall!) === round2(lineScore) ? rows.filter(r => round2(r.overall!) === round2(lineScore)).length : 0;
  const near = live && lineScore !== undefined && n < rows.length ? rows.filter(r => Math.abs(r.overall! - lineScore) <= 0.25).length : 0;
  const swap = live ? flipped.filter(r => r.overall !== undefined).slice(0, n).filter(r => !natural.has(r.applicant.id)).length : 0;
  const swapPct = rows.length ? Math.round((1 - n / rows.length) * 100) : 0;
  const readers = Math.max(1, cycle.reviewerIds.length), next = round === 'application' ? 'technical' : 'behavioral';
  const verb = round === 'behavioral' ? 'Join the class' : 'Advance';
  const shown = q ? rows.filter(r => (r.applicant.name + r.applicant.email).toLowerCase().includes(q.toLowerCase())) : rows;
  const finalize = async () => {
    const s = Object.fromEntries(rows.map(r => [r.applicant.id, { score: round2(r.overall!), rank: r.rank, reason: over[r.applicant.id]?.reason }]));
    if (await run(() => api.finalize(cycle.id, round, picked.map(r => r.applicant.id), s), round === 'behavioral' ? 'Class saved.' : `${plural(picked.length, 'applicant')} moved to the ${ROUND_LABEL[next].toLowerCase()}.`)) { drafts.delete(key); setTab('emails'); }
  };
  return <>
    <div className="toolbar">
      <div className="views" role="group" aria-label="Round">{ROUNDS.slice(0, ROUNDS.indexOf(current) + 1).map(r => <button key={r} className={`view ${round === r ? 'on' : ''}`} aria-pressed={round === r} onClick={() => setRound(r)}>{ROUND_LABEL[r]}</button>)}</div>
      <SearchInput value={q} onChange={setQ} placeholder="Find an applicant" />
      {!live && cycle.round !== 'application' && ROUNDS[ROUNDS.indexOf(round) + 1] === (cycle.round === 'done' ? undefined : cycle.round) && <Button size="sm" icon="undo" onClick={() => setUndo(true)}>Undo this cut</Button>}
    </div>
    {!rows.length ? <Empty title="No complete scores yet" icon="clock">An applicant is ranked once everyone assigned to them has submitted.{waiting > 0 && ` ${plural(waiting, 'applicant is', 'applicants are')} waiting.`}</Empty> : <>
      <section className="atp-cut" aria-label="Score distribution and cut line">
        <Strip rows={rows} isIn={isIn} line={live ? lineScore : undefined} onOpen={open} />
        {live && <div className="atp-cut-controls">
          <label className="atp-slider"><span><strong>{picked.length}</strong> {round === 'behavioral' ? 'join the class' : 'advance'}</span>
            <input type="range" min={1} max={rows.length} value={n} onChange={e => setKeep(+e.target.value)} aria-valuetext={`Keep the top ${n} of ${rows.length}`} /><span className="muted">Cuts the bottom {swapPct}%</span></label>
          {round !== 'behavioral' && <p className="muted small">{picked.length} interviews with two exec each is about {Math.ceil(picked.length * 2 / readers)} per person.</p>}
          <Button variant="primary" disabled={busy || waiting > 0 || !picked.length} onClick={() => setClosing(true)}>{round === 'behavioral' ? `Choose these ${picked.length}` : `Advance ${picked.length}, decline ${rows.length - picked.length}`}</Button>
        </div>}
      </section>
      {live && <div className="atp-flags">
        {waiting > 0 && <div className="callout warn"><Icon name="clock" /><div><strong>{plural(waiting, 'applicant isn\'t', 'applicants aren\'t')} ranked yet.</strong> The round can close when every score is in.</div></div>}
        {tied > 1 && <div className="callout warn"><Icon name="alert" /><div><strong>{tied} people are tied at the line.</strong> Move the line, or use "Add reader" to break the tie.</div></div>}
        {near > 1 && !tied && <div className="callout"><Icon name="info" /><div>{near} people are within a quarter point of the line. Read their notes before you cut.</div></div>}
        <label className="check atp-adjust"><input type="checkbox" checked={cycle.adjustReaders} disabled={round !== 'application' || busy} onChange={e => run(() => api.updateCycle(cycle.id, { adjustReaders: e.target.checked }))} /><span>Correct for harsh and lenient readers<small className="muted">{swap ? `${cycle.adjustReaders ? 'Turning this off' : 'Turning this on'} would change ${plural(swap, 'person', 'people')} above the line.` : 'It makes no difference to this cut.'}{round !== 'application' && ' Fixed after the first cut.'}</small></span></label>
      </div>}
      {narrow ? null : <div className="atp-rank-head" aria-hidden="true"><span /><span>Applicant</span><span className="atp-axis"><i>1</i><i>Reader scores</i><i>10</i></span><span className="num">{round === 'application' ? 'Score' : 'Overall'}</span><span /></div>}
      <ol className="atp-rank">
        {shown.map((r, i) => { const id = r.applicant.id, inn = isIn(id), o = over[id], d = outcome.get(id), line = live && !q && i === n; return <React.Fragment key={id}>
          {line && <li className="atp-line" aria-label="Cut line"><span>Cut line at {fmt1(lineScore)}</span></li>}
          <li className={`atp-row ${inn ? 'in' : 'out'}`}>
            <span className="atp-pos">{r.rank}</span>
            <button className="atp-who" onClick={() => open(id)}><strong>{r.applicant.name}</strong><small>{byline(r.applicant)}{round !== 'application' && ` · ${ROUNDS.slice(0, ROUNDS.indexOf(round) + 1).map(x => fmt1(r.byRound[x])).join(' / ')}`}</small></button>
            <Track r={r} score={r.byRound[round]!} name={name} />
            <span className="atp-num">{fmt1(r.overall)}</span>
            <span className="atp-act">
              {(o || (!live && d?.reason)) && <Badge tone="gold" title={o?.reason ?? d?.reason}>{inn ? 'Moved up' : 'Moved down'}</Badge>}
              {!live && !d?.reason && <Badge tone={inn ? 'green' : 'neutral'}>{inn ? round === 'behavioral' ? 'In the class' : 'Advanced' : 'Declined'}</Badge>}
              {live && (r.gap >= GAP_FLAG || (tied > 1 && round2(r.overall!) === round2(lineScore!))) && r.reads.length < cycle.reviewerIds.length && <Button size="sm" variant="ghost" disabled={busy} title={r.gap >= GAP_FLAG ? `Readers are ${r.gap.toFixed(1)} points apart` : 'Tied at the cut line'} onClick={() => run(() => api.addReader(id), 'Another reader was assigned. This person is unranked until they finish.')}>Add reader</Button>}
              {live && (o ? <Button size="sm" variant="ghost" onClick={() => { const { [id]: _, ...rest } = over; setOver(rest); }}>Undo</Button> : <Button size="sm" variant="ghost" onClick={() => setAsk({ row: r, up: !inn })}>{inn ? 'Move down' : 'Move up'}</Button>)}
            </span>
          </li></React.Fragment>; })}
      </ol></>}
    {ask && <Override row={ask.row} up={ask.up} verb={verb} onClose={() => setAsk(null)} onSave={reason => { setOver({ ...over, [ask.row.applicant.id]: { up: ask.up, reason } }); setAsk(null); toast({ text: 'Saved. It takes effect when you close the round.' }); }} />}
    {closing && <Confirm title={round === 'behavioral' ? `Choose this class of ${picked.length}?` : `Close the ${ROUND_LABEL[round].toLowerCase()} round?`} confirmLabel={round === 'behavioral' ? 'Choose class' : 'Close round'} onClose={() => setClosing(false)} onConfirm={finalize}
      body={<><p><strong>{plural(picked.length, 'applicant')}</strong> {round === 'behavioral' ? 'will join the class' : `will move to the ${ROUND_LABEL[next].toLowerCase()}`}. <strong>{rows.length - picked.length}</strong> will be declined.{Object.keys(over).length > 0 && ` This includes ${plural(Object.keys(over).length, 'exec override')}.`}</p><p>No one is emailed yet. You can undo this until you mark an email as sent or someone submits a score in the next round.</p></>} />}
    {undo && <Confirm title="Undo this cut?" confirmLabel="Undo cut" onClose={() => setUndo(false)} onConfirm={() => run(() => api.reopen(cycle.id), 'Cut undone.')} body={<p>Everyone goes back to this round. Interviewers assigned for the next round are cleared.</p>} />}
  </>;
}

/** Each reader is a mark; the bar between them shows how far apart they were. */
function Track({ r, score, name }: { r: Row; score: number; name: (id: string) => string }) {
  const x = (v: number) => `${((v - 1) / 9) * 100}%`, t = r.reads.map(z => z.total), lo = Math.min(...t), hi = Math.max(...t);
  const text = r.reads.map(z => `${name(z.reviewerId)} ${z.total.toFixed(1)}`).join(', ');
  return <span className={`atp-track ${r.gap >= GAP_FLAG ? 'wide' : ''}`} role="img" aria-label={`Reader scores: ${text}`} title={text}>
    <i className="t-span" style={{ left: x(lo), width: `calc(${x(hi)} - ${x(lo)})` }} />{r.reads.map(z => <i key={z.assignmentId} className="t-read" style={{ left: x(z.total) }} />)}<i className="t-mean" style={{ left: x(score) }} /></span>;
}

function Strip({ rows, isIn, line, onOpen }: { rows: Row[]; isIn: (id: string) => boolean; line?: number; onOpen: (id: string) => void }) {
  const STEP = 0.25, bins = Array.from({ length: 37 }, (_, i) => ({ at: 1 + i * STEP, rows: [] as Row[] }));
  for (const r of rows) bins[Math.max(0, Math.min(36, Math.round((r.overall! - 1) / STEP)))].rows.push(r);
  const tall = Math.max(6, ...bins.map(b => b.rows.length));
  return <div className="atp-strip" style={{ '--tall': tall } as React.CSSProperties}>
    <div className="s-plot">{bins.map(b => <div key={b.at} className="s-bin">{b.rows.sort((a, z) => Number(isIn(z.applicant.id)) - Number(isIn(a.applicant.id))).map(r => <button key={r.applicant.id} tabIndex={-1} className={isIn(r.applicant.id) ? 'in' : ''} title={`${r.applicant.name}, ${fmt1(r.overall)}`} aria-label={`${r.applicant.name}, ${fmt1(r.overall)}`} onClick={() => onOpen(r.applicant.id)} />)}</div>)}
      {line !== undefined && <span className="s-line" style={{ left: `${((line - 1 + STEP / 2) / (9 + STEP)) * 100}%` }}><b>{fmt1(line)}</b></span>}</div>
    <div className="s-axis" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <span key={i} style={{ left: `${((i + STEP / 2) / (9 + STEP)) * 100}%` }}>{i + 1}</span>)}</div>
  </div>;
}

function Override({ row, up, onClose, onSave }: { row: Row; up: boolean; verb: string; onClose: () => void; onSave: (reason: string) => void }) {
  const [reason, setReason] = React.useState(''), ok = wordCount(reason) >= 3;
  return <Modal title={`${up ? 'Move up' : 'Move down'}: ${row.applicant.name}`} subtitle={`Ranked ${row.rank} with ${fmt1(row.overall)}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!ok} onClick={() => onSave(reason.trim())}>{up ? 'Move up' : 'Move down'}</Button></>}>
    <label className="field"><span className="label">Why should this person {up ? 'advance despite' : 'be declined despite'} their score?</span><textarea className="input" rows={3} value={reason} data-autofocus onChange={e => setReason(e.target.value)} maxLength={500} /><span className="field-hint">Other exec can see this. Use something specific from the application or interview.</span></label></Modal>;
}
