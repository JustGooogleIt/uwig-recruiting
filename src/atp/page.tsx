// Applicants: the exec side of ATP admissions.
import React from 'react';
import { useApp } from '../app/store';
import { Button, Empty, PageHead, Select, Tabs } from '../ui/kit';
import type { AtpApi } from './api';
import { AtpContext } from './context';
import type { Snapshot } from './types';
import { OverviewTab, StageHeader } from './overview';
import { ScoreTab } from './score';
import { InterviewTab } from './interview';
import { RankingTab } from './ranking';
import { EmailsTab, pendingBatches } from './emails';
import { NewCycle, SetupTab } from './setup';
import { ApplicantDrawer } from './drawer';

export function ApplicantsPage({ api }: { api: AtpApi }) {
  const { db, me, toast, tab: appTab, setTab } = useApp();
  const [snap, setSnap] = React.useState<Snapshot | null>(null);
  const [err, setErr] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);
  const cycleId = React.useRef<string | undefined>(), last = React.useRef(0);
  const refresh = React.useCallback(async (id?: string) => {
    if (id) cycleId.current = id;
    const s = await api.load(cycleId.current); cycleId.current = s.cycle?.id; last.current = Date.now(); setSnap(s); setErr('');
  }, [api]);
  const first = React.useCallback(() => { refresh().catch(e => setErr(e instanceof Error ? e.message : 'Could not load applicants.')); }, [refresh]);
  React.useEffect(first, [first]);
  React.useEffect(() => {
    const on = () => { if (document.visibilityState === 'visible' && Date.now() - last.current > 30_000) refresh().catch(() => {}); };
    document.addEventListener('visibilitychange', on); return () => document.removeEventListener('visibilitychange', on);
  }, [refresh]);
  const run = React.useCallback(async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try { await work(); await refresh(); if (done) toast({ text: done }); return true; }
    catch (e) { toast({ text: e instanceof Error ? e.message : 'Something went wrong. Try again.', tone: 'error' }); refresh().catch(() => {}); return false; }
    finally { setBusy(false); }
  }, [refresh, toast]);

  if (err && !snap) return <div className="page"><PageHead title="ATP applicants" /><Empty title="Couldn't load applicants" icon="alert" action={<Button variant="primary" onClick={first}>Try again</Button>}>{err}</Empty></div>;
  if (!snap) return <div className="page"><PageHead title="ATP applicants" /><p className="muted" role="status">Loading applicants…</p></div>;
  if (!snap.cycle || creating) return <NewCycle api={api} previous={snap.cycle} onCancel={snap.cycle ? () => setCreating(false) : undefined} onDone={async id => { setCreating(false); setTab('setup'); await refresh(id); }} />;

  const cycle = snap.cycle, r = cycle.round;
  const activeLeads = db.members.filter(m => cycle.leadIds.includes(m.id) && m.role === 'exec' && m.active !== false);
  const lead = cycle.leadIds.includes(me.id) || !activeLeads.length;
  const mine = cycle.released ? snap.assignments.filter(a => a.reviewerId === me.id && a.round === r && !a.recused && !a.submittedAt && snap.applicants.find(p => p.id === a.applicantId)?.outcome === 'active').length : 0;
  // Until it's published, the setup is a draft every exec can read, comment on and sign off.
  const draft = !cycle.published && r === 'application' && !snap.applicants.length;
  const tabs = [
    ...(lead && !draft ? [{ id: 'overview', label: 'Overview' }] : []),
    ...(draft ? [{ id: 'setup', label: 'Setup draft', count: snap.comments.filter(c => !c.resolved).length || undefined }] : []),
    ...(draft ? [] : [{ id: 'score', label: r === 'application' || r === 'done' ? 'My reads' : 'Interviews', count: mine || undefined },
    { id: 'ranking', label: lead ? 'Ranking' : 'Results' }]),
    ...(lead && !draft ? [{ id: 'emails', label: 'Emails', count: pendingBatches(snap).length || undefined }, { id: 'setup', label: 'Setup' }] : [])];
  const tab = tabs.some(t => t.id === appTab) ? appTab! : tabs[0].id;
  return (
    <AtpContext.Provider value={{ lead, api, snap, cycle, busy, run, refresh, open: setOpenId, tab, setTab }}>
      <div className="page">
        <StageHeader actions={<>
          {snap.cycles.length > 1 && <Select ariaLabel="Recruiting cycle" value={cycle.id} onChange={id => { refresh(id).catch(() => {}); }} options={snap.cycles.map(c => ({ value: c.id, label: c.name }))} />}
          {r === 'done' && lead && <Button icon="plus" onClick={() => setCreating(true)}>New cycle</Button>}</>}>
          <Tabs label="ATP admissions" value={tab} onChange={setTab} tabs={tabs} />
        </StageHeader>
        <div role="tabpanel" aria-labelledby={`tab-${tab}`} className="tabpanel">
          {tab === 'overview' && <OverviewTab />}
          {tab === 'score' && (r === 'technical' || r === 'behavioral' ? <InterviewTab key={r} /> : <ScoreTab />)}
          {tab === 'ranking' && <RankingTab key={r} />}
          {tab === 'emails' && <EmailsTab />}
          {tab === 'setup' && <SetupTab key={cycle.id} />}
        </div>
      </div>
      {openId && <ApplicantDrawer id={openId} onClose={() => setOpenId(null)} />}
    </AtpContext.Provider>
  );
}
